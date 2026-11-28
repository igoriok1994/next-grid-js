// Runs a command inside a Windows job object and ends every process left in the job when the
// command exits. The job holds the command and all its descendants, including those whose parent
// already exited, so cleanup never depends on process ids. If this helper dies, closing the job
// handle ends the same processes (JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE).
//
// Usage: JobRun.exe <command line>. The rest of the helper's own command line is passed to
// CreateProcess unchanged, so the caller's quoting carries over. Built by scripts/test-browser.mjs.
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

static class JobRun
{
    [StructLayout(LayoutKind.Sequential)]
    struct StartupInfo
    {
        public int cb;
        public IntPtr reserved, desktop, title;
        public int x, y, xSize, ySize, xCountChars, yCountChars, fillAttribute, flags;
        public short showWindow, reserved2Size;
        public IntPtr reserved2, stdInput, stdOutput, stdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInformation
    {
        public IntPtr process, thread;
        public int processId, threadId;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct BasicLimitInformation
    {
        public long perProcessUserTimeLimit, perJobUserTimeLimit;
        public uint limitFlags;
        public UIntPtr minimumWorkingSetSize, maximumWorkingSetSize;
        public uint activeProcessLimit;
        public UIntPtr affinity;
        public uint priorityClass, schedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct IoCounters
    {
        public ulong reads, writes, others, readBytes, writeBytes, otherBytes;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ExtendedLimitInformation
    {
        public BasicLimitInformation basic;
        public IoCounters io;
        public UIntPtr processMemoryLimit, jobMemoryLimit, peakProcessMemoryUsed, peakJobMemoryUsed;
    }

    const int ExtendedLimitInformationClass = 9;
    const uint KillOnJobClose = 0x2000;
    const uint CreateSuspended = 0x4;
    const int UseStdHandles = 0x100;
    const uint Infinite = 0xFFFFFFFF;

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr CreateJobObject(IntPtr attributes, string name);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref ExtendedLimitInformation info, int length);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateJobObject(IntPtr job, uint exitCode);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcess(string application, System.Text.StringBuilder commandLine, IntPtr processAttributes,
        IntPtr threadAttributes, bool inheritHandles, uint flags, IntPtr environment, string directory,
        ref StartupInfo startup, out ProcessInformation information);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint ResumeThread(IntPtr thread);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateProcess(IntPtr process, uint exitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetExitCodeProcess(IntPtr process, out uint exitCode);

    [DllImport("kernel32.dll")]
    static extern IntPtr GetStdHandle(int handle);

    static int Main()
    {
        string command = StripFirstArgument(Environment.CommandLine);
        if (command.Length == 0)
        {
            Console.Error.WriteLine("JobRun: missing command");
            return 2;
        }

        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) throw new Win32Exception();
        var limits = new ExtendedLimitInformation();
        limits.basic.limitFlags = KillOnJobClose;
        if (!SetInformationJobObject(job, ExtendedLimitInformationClass, ref limits, Marshal.SizeOf(limits)))
            throw new Win32Exception();

        var startup = new StartupInfo();
        startup.cb = Marshal.SizeOf(startup);
        startup.flags = UseStdHandles;
        startup.stdInput = GetStdHandle(-10);
        startup.stdOutput = GetStdHandle(-11);
        startup.stdError = GetStdHandle(-12);
        ProcessInformation process;
        if (!CreateProcess(null, new System.Text.StringBuilder(command), IntPtr.Zero, IntPtr.Zero, true,
                CreateSuspended, IntPtr.Zero, null, ref startup, out process))
            throw new Win32Exception();
        // Joining the job before the first instruction runs leaves no window for an untracked child.
        if (!AssignProcessToJobObject(job, process.process))
        {
            // The suspended process is outside the job, so end it through its own handle.
            var error = new Win32Exception();
            TerminateProcess(process.process, 1);
            throw error;
        }
        ResumeThread(process.thread);
        WaitForSingleObject(process.process, Infinite);
        uint exitCode;
        GetExitCodeProcess(process.process, out exitCode);
        TerminateJobObject(job, 1);
        return (int)exitCode;
    }

    static string StripFirstArgument(string commandLine)
    {
        int index = 0;
        if (commandLine.Length > 0 && commandLine[0] == '"')
        {
            index = commandLine.IndexOf('"', 1);
            index = index < 0 ? commandLine.Length : index + 1;
        }
        else
        {
            while (index < commandLine.Length && commandLine[index] != ' ' && commandLine[index] != '\t') index++;
        }
        return commandLine.Substring(index).TrimStart(' ', '\t');
    }
}
