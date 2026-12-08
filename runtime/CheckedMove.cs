using System;
using System.IO;
using System.Text;
using System.Security.Cryptography;
using System.Runtime.InteropServices;
using System.ComponentModel;
using Microsoft.Win32.SafeHandles;

// Renames the very handle whose bytes were checked. Concurrent write/delete handles conflict.
public static class CheckedMove {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern SafeFileHandle CreateFileW(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool SetFileInformationByHandle(SafeFileHandle file,int cls,IntPtr info,uint size);
    [StructLayout(LayoutKind.Sequential)]
    struct FileInfo {
        public uint Attributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME Creation,Access,Write;
        public uint Volume,SizeHigh,SizeLow,Links,IndexHigh,IndexLow;
    }
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool GetFileInformationByHandle(SafeFileHandle handle,out FileInfo info);
    public static void Move(string source,string destination,string expected) {
        using(var h=CreateFileW(source,0x80010000,1,IntPtr.Zero,3,0x00200000,IntPtr.Zero)) {
            if(h.IsInvalid)throw new Win32Exception(Marshal.GetLastWin32Error());
            FileInfo info;
            if(!GetFileInformationByHandle(h,out info))throw new Win32Exception(Marshal.GetLastWin32Error());
            if((info.Attributes & 0x410)!=0 || info.Links!=1)throw new IOException("Linked or non-regular source");
            using(var stream=new FileStream(h,FileAccess.Read)) {
                if(!String.Equals(Convert.ToHexString(SHA256.HashData(stream)),expected,StringComparison.Ordinal))throw new IOException("Changed source");
                byte[] name=Encoding.Unicode.GetBytes(Path.GetFullPath(destination));
                int lengthOffset=IntPtr.Size*2, nameOffset=lengthOffset+4, size=nameOffset+name.Length+2;
                IntPtr buffer=Marshal.AllocHGlobal(size);
                try {
                    Marshal.Copy(new byte[size],0,buffer,size);
                    Marshal.WriteInt32(buffer,lengthOffset,name.Length);
                    Marshal.Copy(name,0,IntPtr.Add(buffer,nameOffset),name.Length);
                    if(!SetFileInformationByHandle(h,3,buffer,(uint)size))throw new Win32Exception(Marshal.GetLastWin32Error());
                } finally {Marshal.FreeHGlobal(buffer);}
            }
        }
    }
}