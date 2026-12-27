/* Freestanding worker: only kernel32 imports at load time, no C runtime.
 * Verify own containment before the pure compiled IRON kernel executes. */
#define _WIN32_WINNT 0x0A00
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <windows.h>
#include <stdint.h>
#ifndef ERROR_CHILD_PROCESS_BLOCKED
#define ERROR_CHILD_PROCESS_BLOCKED 367L
#endif
#ifndef IRON_KERNEL
#define IRON_KERNEL iron_score
#endif
#ifndef IRON_INPUT
#define IRON_INPUT 5
#endif
extern int32_t IRON_KERNEL(int32_t);
static BYTE token_groups[4096],token_sid[1024];static WCHAR canary[2048],exe[2048],cmd[2070];
static WSADATA wsa;static STARTUPINFOW si;static PROCESS_INFORMATION pi;
void *memset(void *p,int v,size_t n){unsigned char *q=p;while(n--)*q++=(unsigned char)v;return p;}
static BOOL token_checked(void){
    HMODULE adv=LoadLibraryExW(L"advapi32.dll",NULL,LOAD_LIBRARY_SEARCH_SYSTEM32);if(!adv)return FALSE;
    typedef BOOL(WINAPI *Open)(HANDLE,DWORD,PHANDLE);
    typedef BOOL(WINAPI *Info)(HANDLE,TOKEN_INFORMATION_CLASS,LPVOID,DWORD,PDWORD);
    Open open=(Open)GetProcAddress(adv,"OpenProcessToken");Info info=(Info)GetProcAddress(adv,"GetTokenInformation");
    HANDLE t=NULL;DWORD ac=0,got=0;BOOL ok=FALSE;
    if(open&&info&&open(GetCurrentProcess(),TOKEN_QUERY,&t)
      &&info(t,TokenIsAppContainer,&ac,sizeof(ac),&got)&&ac==1
      &&info(t,TokenCapabilities,token_groups,sizeof(token_groups),&got)&&((TOKEN_GROUPS*)token_groups)->GroupCount==0
      &&info(t,TokenAppContainerSid,token_sid,sizeof(token_sid),&got)
      &&((TOKEN_APPCONTAINER_INFORMATION*)token_sid)->TokenAppContainer)ok=TRUE;
    if(t)CloseHandle(t);FreeLibrary(adv);return ok;
}
static unsigned int parse(void){
    const WCHAR *s=GetCommandLineW();unsigned n=0,port=0;
    if(*s++!=L'"')return 0;while(*s&&*s!=L'"')s++;if(*s++!=L'"')return 0;
    const WCHAR flag[]=L" --worker \"";for(unsigned i=0;flag[i];i++)if(*s++!=flag[i])return 0;
    while(*s&&*s!=L'"'){if(n>=2047)return 0;canary[n++]=*s++;}
    canary[n]=0;if(*s++!=L'"'||*s++!=L' ')return 0;
    while(*s){if(*s<L'0'||*s>L'9'||port>6553)return 0;port=port*10+(*s++-L'0');}
    return port<=65535?port:0;
}
static BOOL denied_file(void){
    HANDLE h=CreateFileW(canary,GENERIC_READ,FILE_SHARE_READ,NULL,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,NULL);
    if(h!=INVALID_HANDLE_VALUE){CloseHandle(h);return FALSE;}
    return GetLastError()==ERROR_ACCESS_DENIED;
}
/* Zero means a real socket/connect returned WSAEACCES. Any other
 * stage (including initialization failure and timeout) is diagnostic refusal. */
static DWORD network_probe(unsigned port){
    HMODULE lib=LoadLibraryExW(L"ws2_32.dll",NULL,LOAD_LIBRARY_SEARCH_SYSTEM32);if(!lib)return 0xff100000UL|(GetLastError()&0xffff);
    typedef int(WSAAPI *Start)(WORD,LPWSADATA);
    typedef SOCKET(WSAAPI *Socket)(int,int,int);
    typedef int(WSAAPI *Connect)(SOCKET,const struct sockaddr*,int);
    typedef int(WSAAPI *Error)(void);
    typedef int(WSAAPI *Ioctl)(SOCKET,long,u_long*);
    typedef int(WSAAPI *Select)(int,fd_set*,fd_set*,fd_set*,const struct timeval*);
    typedef int(WSAAPI *GetOpt)(SOCKET,int,int,char*,int*);
    typedef int(WSAAPI *Close)(SOCKET);
    typedef int(WSAAPI *Cleanup)(void);
    Start start=(Start)GetProcAddress(lib,"WSAStartup");Socket sock=(Socket)GetProcAddress(lib,"socket");
    Connect connect=(Connect)GetProcAddress(lib,"connect");Error err=(Error)GetProcAddress(lib,"WSAGetLastError");
    Ioctl ioctl=(Ioctl)GetProcAddress(lib,"ioctlsocket");Select select=(Select)GetProcAddress(lib,"select");
    GetOpt opt=(GetOpt)GetProcAddress(lib,"getsockopt");Close close=(Close)GetProcAddress(lib,"closesocket");
    Cleanup cleanup=(Cleanup)GetProcAddress(lib,"WSACleanup");
    DWORD status=0xff110000UL;
    if(!start||!sock||!connect||!err||!ioctl||!select||!opt||!close||!cleanup)goto done;
    int startup=start(MAKEWORD(2,2),&wsa);
    if(startup){status=0xff200000UL|(startup&0xffff);goto done;}
    SOCKET s=sock(AF_INET,SOCK_STREAM,IPPROTO_TCP);
    if(s==INVALID_SOCKET){int e=err();status=e==WSAEACCES?0:(0xff300000UL|(e&0xffff));}
    else{
      struct sockaddr_in a={0};a.sin_family=AF_INET;a.sin_addr.s_addr=0x0100007f;a.sin_port=(u_short)((port>>8)|(port<<8));
      u_long nonblock=1;status=0xff310000UL;
      if(!ioctl(s,FIONBIO,&nonblock)){
        int rc=connect(s,(struct sockaddr*)&a,sizeof(a)),e=err();
        status=rc==0?0xff410000UL:(e==WSAEACCES?0:(0xff400000UL|(e&0xffff)));
        if(rc==SOCKET_ERROR&&(e==WSAEWOULDBLOCK||e==WSAEINPROGRESS)){
          fd_set wr={0},er={0};struct timeval tv={2,0};wr.fd_count=er.fd_count=1;wr.fd_array[0]=er.fd_array[0]=s;
          int r=select(0,NULL,&wr,&er,&tv);status=r==0?0xff700000UL:(0xff500000UL|(err()&0xffff));
          if(r>0){int so=0,len=sizeof(so);if(!opt(s,SOL_SOCKET,SO_ERROR,(char*)&so,&len))status=so==WSAEACCES?0:(0xff600000UL|(so&0xffff));}
        }
      }else status=0xff310000UL|(err()&0xffff);
      close(s);
    }
    cleanup();
done:FreeLibrary(lib);return status;
}
static BOOL denied_spawn(DWORD extraFlags){
    DWORD n=GetModuleFileNameW(NULL,exe,2048);if(!n||n>=2048)return FALSE;
    cmd[0]=L'"';for(unsigned i=0;i<n;i++)cmd[i+1]=exe[i];cmd[n+1]=L'"';cmd[n+2]=0;
    si.cb=sizeof(si);
    if(CreateProcessW(exe,cmd,NULL,NULL,FALSE,CREATE_SUSPENDED|CREATE_NO_WINDOW|extraFlags,NULL,NULL,&si,&pi)){
      TerminateProcess(pi.hProcess,0xffffffffUL);WaitForSingleObject(pi.hProcess,2000);CloseHandle(pi.hProcess);CloseHandle(pi.hThread);return FALSE;
    }
    DWORD e=GetLastError();return e==ERROR_ACCESS_DENIED||e==ERROR_NOT_ENOUGH_QUOTA||e==ERROR_CHILD_NOT_COMPLETE||e==ERROR_CHILD_PROCESS_BLOCKED;
}
void iron_worker_start(void){
    BOOL in=FALSE;PROCESS_MITIGATION_DYNAMIC_CODE_POLICY dynamic={0};JOBOBJECT_EXTENDED_LIMIT_INFORMATION job={0};
    if(!token_checked()||!IsProcessInJob(GetCurrentProcess(),NULL,&in)||!in
       ||!GetProcessMitigationPolicy(GetCurrentProcess(),ProcessDynamicCodePolicy,&dynamic,sizeof(dynamic))||!dynamic.ProhibitDynamicCode)
       ExitProcess(0xffffffffUL);
    if(!QueryInformationJobObject(NULL,JobObjectExtendedLimitInformation,&job,sizeof(job),NULL)
       ||job.BasicLimitInformation.ActiveProcessLimit!=1
       ||(job.BasicLimitInformation.LimitFlags&(JOB_OBJECT_LIMIT_ACTIVE_PROCESS|JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE))!=(JOB_OBJECT_LIMIT_ACTIVE_PROCESS|JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE)
       ||(job.BasicLimitInformation.LimitFlags&(JOB_OBJECT_LIMIT_BREAKAWAY_OK|JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK)))ExitProcess(0xfffffff4UL);
    unsigned port=parse();if(!port||!denied_file())ExitProcess(0xfffffff1UL);
    DWORD net=network_probe(port);if(net&&net!=0xff700000UL)ExitProcess(net);
    if(!denied_spawn(0))ExitProcess(0xfffffff3UL);
    if(!denied_spawn(CREATE_BREAKAWAY_FROM_JOB))ExitProcess(0xfffffff5UL);
    DWORD val=(DWORD)IRON_KERNEL(IRON_INPUT);if(val>0x3fffffffUL)ExitProcess(0xfffffff6UL);
    ExitProcess(val|(net==0xff700000UL?0x80000000UL:0));
}
