using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
public sealed class WorkflowProcessState {
  public int pid; public long expectedTicks; public long? observedTicks; public int? parentPid, ntStatus;
  public string state="UNKNOWN", reason, exceptionType, message; public int? nativeErrorCode, hresult;
  public bool confirmedOwned, stopRequested;
  public int? nominatedParentPid; public long? nominatedParentTicks, parentObservedTicks, observedAtTicks;
  public string parentState;
}
public static class WorkflowProcessTree {
  // A confirmed exit belongs to one PID/creation identity, never to a later reuse.
  // Each controller is single-threaded and bounded; no persistent machine-wide state.
  static readonly Dictionary<string,WorkflowProcessState> terminal=new Dictionary<string,WorkflowProcessState>();
  static readonly Dictionary<string,IntPtr> handles=new Dictionary<string,IntPtr>();
  public static void ReleaseHandles(){foreach(var h in handles.Values)CloseHandle(h);handles.Clear();terminal.Clear();}
  static string Key(int id,long ticks){return id+":"+ticks;}
  static WorkflowProcessState Remember(WorkflowProcessState s){
    if(s.state=="EXITED" && s.expectedTicks>0){s.observedAtTicks=DateTime.UtcNow.Ticks;terminal[Key(s.pid,s.expectedTicks)]=s;}
    return s;
  }
  public static WorkflowProcessState[] ConfirmedExits(){var a=new WorkflowProcessState[terminal.Count];terminal.Values.CopyTo(a,0);return a;}
  public static bool ExcludesParent(WorkflowProcessState child,WorkflowProcessState parent,int parentId,long parentTicks){
    return child.observedTicks>0&&child.parentPid.HasValue&&
      (child.parentPid!=parentId||child.observedTicks<parentTicks||
       (parent.state=="EXITED"&&parent.observedAtTicks.HasValue&&child.observedTicks>parent.observedAtTicks));
  }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct Entry {
    public uint size,usage,id; public UIntPtr heap; public uint module,threads,parent;
    public int priority; public uint flags;
    [MarshalAs(UnmanagedType.ByValTStr,SizeConst=260)] public string exe;
  }
  [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags,uint pid);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool Process32FirstW(IntPtr h,ref Entry e);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool Process32NextW(IntPtr h,ref Entry e);
  [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(uint access,bool inherit,int id);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetProcessTimes(IntPtr h,out long created,out long exited,out long kernel,out long user);
  [DllImport("kernel32.dll",SetLastError=true)] static extern uint WaitForSingleObject(IntPtr h,uint ms);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateProcess(IntPtr h,uint exitCode);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] struct BasicInfo {
    public int exitStatus; public IntPtr peb; public UIntPtr affinity;
    public int priority; public UIntPtr uniquePid,parentPid;
  }
  // P/Invoke resolves this at runtime; unavailable/changed APIs become UNKNOWN.
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h,int kind,out BasicInfo info,int size,out int returned);
  static WorkflowProcessState Error(WorkflowProcessState s,string call,Exception e){
    s.state="UNKNOWN";s.reason=call;s.exceptionType=e.GetType().FullName;s.message=e.Message;s.hresult=e.HResult;
    if(e is Win32Exception w)s.nativeErrorCode=w.NativeErrorCode;return s;
  }
  public static WorkflowProcessState Probe(int id,long ticks,Process startedRoot=null){
    var s=new WorkflowProcessState{pid=id,expectedTicks=ticks,confirmedOwned=ticks>0};
    if(id<=0 || ticks<0){s.reason="invalid_identity";return s;}
    WorkflowProcessState known;if(ticks>0 && terminal.TryGetValue(Key(id,ticks),out known))return known;
    try {
      // The root is the Process returned by our own Start; reuse its existing association.
      if(startedRoot!=null){
        if(startedRoot.Id!=id){s.reason="root_identity_mismatch";return s;}
        s.observedTicks=startedRoot.StartTime.ToUniversalTime().Ticks;
        if(ticks>0&&s.observedTicks!=ticks){s.reason="root_creation_mismatch";return s;}
        s.state=startedRoot.HasExited?"EXITED":"ALIVE";s.reason="started_root_handle";return Remember(s);
      }
      // Explicit query+zero-wait rights only; no debug privilege, token or ACL operations.
      IntPtr h=IntPtr.Zero;bool retained=ticks>0&&handles.TryGetValue(Key(id,ticks),out h);
      if(!retained)h=OpenProcess(0x00101000,false,id);
      // For a nonzero PID and these fixed rights, .NET 10 IsProcessRunning
      // likewise treats ERROR_INVALID_PARAMETER as absent, even without a
      // previously captured creation time. Never cache an unbound PID identity.
      if(h==IntPtr.Zero){int code=Marshal.GetLastWin32Error();if(code==87){s.state="EXITED";s.reason=ticks>0?"kernel_invalid_pid":"candidate_pid_absent";return Remember(s);}return Error(s,"OpenProcess(query|synchronize)",new Win32Exception(code));}
      try {
        long c,e,k,u;if(!GetProcessTimes(h,out c,out e,out k,out u))return Error(s,"GetProcessTimes",new Win32Exception());
        s.observedTicks=DateTime.FromFileTimeUtc(c).Ticks;
        if(ticks>0 && s.observedTicks!=ticks){
          s.reason="identity_mismatch_or_pid_reuse";s.confirmedOwned=false;
          if(s.observedTicks>ticks){s.state="EXITED";return Remember(s);}
          return s;
        }
        string identity=Key(id,s.observedTicks.Value);
        if(!retained&&!handles.ContainsKey(identity)){handles[identity]=h;retained=true;}
        if(ticks==0){
          BasicInfo info;int returned;int status=NtQueryInformationProcess(h,0,out info,Marshal.SizeOf(typeof(BasicInfo)),out returned);
          s.ntStatus=status;
          if(status!=0 || returned!=Marshal.SizeOf(typeof(BasicInfo)) || info.uniquePid.ToUInt64()!=(ulong)id){s.reason="same_handle_parent_query_failed";return s;}
          if(info.parentPid.ToUInt64()>int.MaxValue){s.reason="invalid_parent_identity";return s;}
          s.parentPid=(int)info.parentPid.ToUInt64();
        }
        uint wait=WaitForSingleObject(h,0);
        if(wait==0){s.state="EXITED";s.reason="signaled_process";}
        else if(wait==258){s.state="ALIVE";s.reason="nonsignaled_process";}
        else return Error(s,"WaitForSingleObject(0)",new Win32Exception());
        return Remember(s);
      } finally {if(!retained)CloseHandle(h);}
    }catch(Exception e){return Error(s,"Probe",e);}
  }
  public static List<WorkflowProcessState> Track(Dictionary<int,long> owned,Process startedRoot=null){
    var diagnostics=new List<WorkflowProcessState>();var parents=new Dictionary<int,int>();
    var h=CreateToolhelp32Snapshot(2,0);
    if(h==new IntPtr(-1)){diagnostics.Add(Error(new WorkflowProcessState(),"CreateToolhelp32Snapshot",new Win32Exception()));return diagnostics;}
    try {
      var e=new Entry();e.size=(uint)Marshal.SizeOf(typeof(Entry));
      if(!Process32FirstW(h,ref e)){diagnostics.Add(Error(new WorkflowProcessState(),"Process32First",new Win32Exception()));return diagnostics;}
      do{parents[(int)e.id]=(int)e.parent;}while(Process32NextW(h,ref e));
      int last=Marshal.GetLastWin32Error();if(last!=18)diagnostics.Add(Error(new WorkflowProcessState(),"Process32Next",new Win32Exception(last)));
    }finally{CloseHandle(h);}
    bool changed;
    do{changed=false;foreach(var pair in parents){
      if(!owned.ContainsKey(pair.Value))continue;
      if(owned.ContainsKey(pair.Key)){
        // Retain the old terminal evidence; accept a reused PID only after the
        // ordinary live-parent/creation checks below independently establish it.
        if(startedRoot!=null && pair.Key==startedRoot.Id)continue;
        if(Probe(pair.Key,owned[pair.Key]).state!="EXITED")continue;
      }
      var child=Probe(pair.Key,0);
      // Toolhelp only nominates candidates. Bind parent and creation to the SAME
      // child handle, then verify the claimed parent identity is still alive.
      var parent=Probe(pair.Value,owned[pair.Value],startedRoot!=null && pair.Value==startedRoot.Id?startedRoot:null);
      child.nominatedParentPid=pair.Value;child.nominatedParentTicks=owned[pair.Value];
      child.parentState=parent.state;child.parentObservedTicks=parent.observedTicks;child.observedAtTicks=DateTime.UtcNow.Ticks;
      if(ExcludesParent(child,parent,pair.Value,owned[pair.Value])){
        child.state="UNRELATED";child.confirmedOwned=false;child.reason="same_handle_parent_or_creation_excludes_recorded_parent";
        diagnostics.Add(child);continue;
      }
      if(parent.state=="ALIVE" && child.state=="ALIVE" && child.parentPid==pair.Value && child.observedTicks>=owned[pair.Value]){owned[pair.Key]=child.observedTicks.Value;changed=true;}
      else{child.confirmedOwned=false;child.reason="unconfirmed_parentage: "+child.reason;diagnostics.Add(child);}
    }}while(changed);
    return diagnostics;
  }
  public static WorkflowProcessState StopOwned(int id,long ticks,Process startedRoot=null){
    var s=Probe(id,ticks,startedRoot);if(s.state!="ALIVE")return s;
    try {
      if(startedRoot!=null){startedRoot.Kill(false);s.stopRequested=true;return s;}
      if(!s.confirmedOwned){s.state="UNKNOWN";s.reason="stop_refused_unconfirmed_owner";return s;}
      // Verify creation and terminate the same handle, so PID reuse cannot redirect a kill.
      var h=OpenProcess(0x101001,false,id);
      if(h==IntPtr.Zero)return Error(s,"OpenProcess(query|terminate)",new Win32Exception());
      try{long c,e,k,u;if(!GetProcessTimes(h,out c,out e,out k,out u))return Error(s,"Stop.GetProcessTimes",new Win32Exception());
        if(DateTime.FromFileTimeUtc(c).Ticks!=ticks){s.state="UNKNOWN";s.reason="stop_identity_mismatch";return s;}
        if(WaitForSingleObject(h,0)==0){s.state="EXITED";s.reason="signaled_before_terminate";return Remember(s);}
        if(!TerminateProcess(h,1)){
          var error=new Win32Exception();Error(s,"TerminateProcess",error);
          // Preserve the error, but a signaled handle for the SAME verified
          // identity is positive terminal evidence after an exit/kill race.
          if(WaitForSingleObject(h,0)==0){s.state="EXITED";s.reason="terminate_failed_same_handle_exit_confirmed";return Remember(s);}
          return s;
        }
        s.stopRequested=true;return s;
      }finally{CloseHandle(h);}
    }catch(Exception e){return Error(s,"StopOwned",e);}
  }
}
