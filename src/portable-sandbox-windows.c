/* Native Windows x64 self-contained AppContainer supervisor + restricted
 * worker. No arbitrary DLL or executable path is accepted. The embedded freestanding worker PE is
 * copied and relaunched as the worker, never requiring an external launcher.
 * The supervisor remains trusted and unrestricted. */
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <windows.h>
#include <userenv.h>
#include <aclapi.h>
#include <stdio.h>
#include <stdint.h>
#include <wchar.h>
#include <stdlib.h>
#include <process.h>
#include <string.h>
#ifndef PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES
#define PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES 0x00020009
#endif
#ifndef PROCESS_CREATION_MITIGATION_POLICY_PROHIBIT_DYNAMIC_CODE_ALWAYS_ON
#define PROCESS_CREATION_MITIGATION_POLICY_PROHIBIT_DYNAMIC_CODE_ALWAYS_ON (1ULL<<36)
#endif
#ifndef IRON_EXPECTED
#define IRON_EXPECTED 28
#endif
#define REFUSE 125
#define WORKFAIL 0xffffffffUL
#define PATH_CAP 2048
#ifndef IRON_KERNEL
#define IRON_KERNEL iron_score
#endif
#ifndef IRON_INPUT
#define IRON_INPUT 5
#endif
#include "worker-embedded.h"
static BOOL verify_token(HANDLE process, PSID expected) {
    HANDLE t=NULL; DWORD ac=0, got=0; BYTE b[4096], s[1024]; BOOL ok=FALSE;
    if(!OpenProcessToken(process,TOKEN_QUERY,&t))return FALSE;
    if(!GetTokenInformation(t,TokenIsAppContainer,&ac,sizeof(ac),&got)||ac!=1) goto done;
    if(!GetTokenInformation(t,TokenCapabilities,b,sizeof(b),&got)||((TOKEN_GROUPS*)b)->GroupCount!=0)goto done;
    if(!GetTokenInformation(t,TokenAppContainerSid,s,sizeof(s),&got))goto done;
    PSID sid=((TOKEN_APPCONTAINER_INFORMATION*)s)->TokenAppContainer;
    if(!sid||!IsValidSid(sid)||(expected&&!EqualSid(expected,sid)))goto done;
    ok=TRUE;
done: CloseHandle(t);return ok;
}
static BOOL acl_grant(const wchar_t *path, PSID sid, DWORD rights, BOOL protect) {
    PACL old=NULL,newacl=NULL; PSECURITY_DESCRIPTOR sd=NULL; EXPLICIT_ACCESSW e;
    ZeroMemory(&e,sizeof(e));
    e.grfAccessPermissions=rights;e.grfAccessMode=SET_ACCESS;e.grfInheritance=NO_INHERITANCE;
    e.Trustee.TrusteeForm=TRUSTEE_IS_SID;e.Trustee.TrusteeType=TRUSTEE_IS_UNKNOWN;
    e.Trustee.ptstrName=(LPWSTR)sid;
    DWORD r=0;
    if(!protect)r=GetNamedSecurityInfoW((LPWSTR)path,SE_FILE_OBJECT,DACL_SECURITY_INFORMATION,NULL,NULL,&old,NULL,&sd);
    if(!r)r=SetEntriesInAclW(1,&e,old,&newacl);
    if(!r)r=SetNamedSecurityInfoW((LPWSTR)path,SE_FILE_OBJECT,DACL_SECURITY_INFORMATION|(protect?PROTECTED_DACL_SECURITY_INFORMATION:0),NULL,NULL,newacl,NULL);
    if(newacl)LocalFree(newacl); if(sd)LocalFree(sd);
    return r==ERROR_SUCCESS;
}
static BOOL protect_own_canary(const wchar_t *path) {
    HANDLE token=NULL; BYTE b[4096]; DWORD n=0;
    if(!OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token))return FALSE;
    BOOL ok=GetTokenInformation(token,TokenUser,b,sizeof(b),&n)&&acl_grant(path,((TOKEN_USER*)b)->User.Sid,GENERIC_ALL,TRUE);
    CloseHandle(token);return ok;
}
/* Read-only Microsoft NetworkIsolationGetAppContainerConfig:
 * compare only the fresh profile SID, do not expose or modify the list. */
static BOOL no_loopback_exemption(PSID sid) {
    typedef DWORD (WINAPI *QueryConfig)(DWORD *,PSID_AND_ATTRIBUTES *);
    HMODULE fw=LoadLibraryExW(L"FirewallAPI.dll",NULL,LOAD_LIBRARY_SEARCH_SYSTEM32);
    if(!fw)return FALSE;
    QueryConfig query=(QueryConfig)GetProcAddress(fw,"NetworkIsolationGetAppContainerConfig");
    DWORD n=0;PSID_AND_ATTRIBUTES list=NULL;BOOL ok=FALSE;
    if(query&&query(&n,&list)==ERROR_SUCCESS&&(!n||list)){
       ok=TRUE;for(DWORD i=0;i<n;i++){if(list[i].Sid&&EqualSid(sid,list[i].Sid))ok=FALSE;}
    }
    if(list){for(DWORD i=0;i<n;i++)if(list[i].Sid)HeapFree(GetProcessHeap(),0,list[i].Sid);HeapFree(GetProcessHeap(),0,list);}
    FreeLibrary(fw);return ok;
}
static BOOL positive_control(SOCKET listener,const struct sockaddr_in *addr) {
    SOCKET control=socket(AF_INET,SOCK_STREAM,IPPROTO_TCP);if(control==INVALID_SOCKET)return FALSE;
    if(connect(control,(const struct sockaddr*)addr,sizeof(*addr))){closesocket(control);return FALSE;}
    SOCKET accepted=accept(listener,NULL,NULL);closesocket(control);
    if(accepted==INVALID_SOCKET)return FALSE;closesocket(accepted);return TRUE;
}
int wmain(int argc,wchar_t **argv) {
    
    if(argc!=1)return REFUSE;
    WCHAR temp[PATH_CAP]={0},folder[PATH_CAP]={0},exe[PATH_CAP]={0},source[PATH_CAP]={0},
      canary[PATH_CAP]={0},profile[128]={0},cmd[PATH_CAP*2+100]={0};
    BOOL folder_created=FALSE,canary_created=FALSE,profile_created=FALSE,attr_init=FALSE,finished=FALSE;
    BOOL token_verified=FALSE,job_verified=FALSE,started=FALSE,cleanup=TRUE,networkTimeout=FALSE;
    PSID sid=NULL;HANDLE job=NULL,h=NULL,workerLock=NULL;PROCESS_INFORMATION pi;STARTUPINFOEXW si;
    PPROC_THREAD_ATTRIBUTE_LIST attr=NULL;SIZE_T size=0;DWORD observed=WORKFAIL;
    SOCKET listener=INVALID_SOCKET;WSADATA w;BOOL ws=FALSE;struct sockaddr_in addr;int addrlen=sizeof(addr);
    SECURITY_CAPABILITIES caps;JOBOBJECT_EXTENDED_LIMIT_INFORMATION j;
    DWORD64 mitigations=PROCESS_CREATION_MITIGATION_POLICY_PROHIBIT_DYNAMIC_CODE_ALWAYS_ON;
    DWORD err=0;const char *phase="initial";
    ZeroMemory(&pi,sizeof(pi));ZeroMemory(&si,sizeof(si));ZeroMemory(&caps,sizeof(caps));ZeroMemory(&j,sizeof(j));
    if(!GetTempPathW(PATH_CAP,temp)||!GetModuleFileNameW(NULL,source,PATH_CAP))goto done;
    phase="create isolated worker directory";
    if(!GetTempFileNameW(temp,L"IRS",0,folder)||!DeleteFileW(folder)||!CreateDirectoryW(folder,NULL))goto done;
    folder_created=TRUE;
    if(swprintf(exe,PATH_CAP,L"%ls\\worker.exe",folder)<0)goto done;
    h=CreateFileW(exe,GENERIC_WRITE,0,NULL,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,NULL);
    if(h==INVALID_HANDLE_VALUE){h=NULL;goto done;}
    {DWORD n=0;if(!WriteFile(h,worker_binary,sizeof(worker_binary),&n,NULL)||n!=sizeof(worker_binary))goto done;}
    CloseHandle(h);h=NULL;
    workerLock=CreateFileW(exe,GENERIC_READ,FILE_SHARE_READ,NULL,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,NULL);
    if(workerLock==INVALID_HANDLE_VALUE){workerLock=NULL;goto done;}
    {BYTE b[1024];DWORD total=0,n=0;while(total<sizeof(worker_binary)){
       DWORD take=(DWORD)(sizeof(worker_binary)-total);if(take>sizeof(b))take=sizeof(b);
       if(!ReadFile(workerLock,b,take,&n,NULL)||n!=take||memcmp(b,worker_binary+total,n)!=0)goto done;total+=n;
    }if(!ReadFile(workerLock,b,1,&n,NULL)||n)goto done;}
    phase="create private synthetic canary";
    if(!GetTempFileNameW(temp,L"IRC",0,canary))goto done;
    canary_created=TRUE;
    h=CreateFileW(canary,GENERIC_WRITE|GENERIC_READ,0,NULL,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,NULL);
    if(h==INVALID_HANDLE_VALUE){h=NULL;goto done;}
    {DWORD n=0;if(!WriteFile(h,"IRON-SYNTHETIC",14,&n,NULL)||n!=14)goto done;}
    CloseHandle(h);h=NULL;
    if(!protect_own_canary(canary))goto done;
    phase="create temporary AppContainer";
    if(swprintf(profile,128,L"NovaIronV09Sandbox%lu%llu",GetCurrentProcessId(),(unsigned long long)GetTickCount64())<0)goto done;
    {HRESULT hr=CreateAppContainerProfile(profile,profile,L"Temporary IRON Ascension sandbox",NULL,0,&sid);
    if(hr!=S_OK){err=(DWORD)hr;goto done;}}
    profile_created=TRUE;
    phase="verify fresh SID has no loopback exemption";
    if(!no_loopback_exemption(sid))goto done;
    phase="grant only executable read execute";
    if(!acl_grant(folder,sid,FILE_GENERIC_READ|FILE_GENERIC_EXECUTE,FALSE)
      ||!acl_grant(exe,sid,FILE_GENERIC_READ|FILE_GENERIC_EXECUTE,FALSE))goto done;
    phase="create live loopback listener";
    if(WSAStartup(MAKEWORD(2,2),&w))goto done;
    ws=TRUE;listener=socket(AF_INET,SOCK_STREAM,IPPROTO_TCP);if(listener==INVALID_SOCKET)goto done;
    ZeroMemory(&addr,sizeof(addr));addr.sin_family=AF_INET;addr.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
    if(bind(listener,(struct sockaddr*)&addr,sizeof(addr))||listen(listener,1)||getsockname(listener,(struct sockaddr*)&addr,&addrlen))goto done;
    /* Positive control: the listener really accepts a same-host TCP
     * connection before the restricted worker attempts the same endpoint. */
    phase="verify live loopback listener";
    if(!positive_control(listener,&addr))goto done;
    phase="create restrictive process job";
    job=CreateJobObjectW(NULL,NULL);if(!job)goto done;
    j.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE|JOB_OBJECT_LIMIT_ACTIVE_PROCESS;
    j.BasicLimitInformation.ActiveProcessLimit=1;
    if(!SetInformationJobObject(job,JobObjectExtendedLimitInformation,&j,sizeof(j)))goto done;
    phase="configure startup security and mitigation attributes";
    InitializeProcThreadAttributeList(NULL,2,0,&size);if(!size)goto done;
    attr=(LPPROC_THREAD_ATTRIBUTE_LIST)HeapAlloc(GetProcessHeap(),HEAP_ZERO_MEMORY,size);if(!attr)goto done;
    if(!InitializeProcThreadAttributeList(attr,2,0,&size))goto done;
    attr_init=TRUE;caps.AppContainerSid=sid;caps.CapabilityCount=0;caps.Capabilities=NULL;
    if(!UpdateProcThreadAttribute(attr,0,PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,&caps,sizeof(caps),NULL,NULL)
       ||!UpdateProcThreadAttribute(attr,0,PROC_THREAD_ATTRIBUTE_MITIGATION_POLICY,&mitigations,sizeof(mitigations),NULL,NULL))goto done;
    si.StartupInfo.cb=sizeof(si);si.lpAttributeList=attr;
    if(swprintf(cmd,PATH_CAP*2+100,L"\"%ls\" --worker \"%ls\" %u",exe,canary,(unsigned)ntohs(addr.sin_port))<0)goto done;
    phase="create suspended worker";
    if(!CreateProcessW(exe,cmd,NULL,NULL,FALSE,EXTENDED_STARTUPINFO_PRESENT|CREATE_SUSPENDED|CREATE_NO_WINDOW,NULL,folder,&si.StartupInfo,&pi))goto done;
    started=TRUE;
    phase="verify suspended worker token and job";
    token_verified=verify_token(pi.hProcess,sid);
    if(!token_verified||!AssignProcessToJobObject(job,pi.hProcess))goto done;
    {BOOL in=FALSE;job_verified=IsProcessInJob(pi.hProcess,job,&in)&&in;}
    if(!job_verified)goto done;
    /* The incompatible separate child-process mitigation is replaced by a
     * kernel-enforced non-breakaway job with exactly one process, checked
     * again in the worker before it runs either mandatory spawn probe. */
    {JOBOBJECT_EXTENDED_LIMIT_INFORMATION actual={0};
    if(!QueryInformationJobObject(job,JobObjectExtendedLimitInformation,&actual,sizeof(actual),NULL)
       ||actual.BasicLimitInformation.ActiveProcessLimit!=1
       ||(actual.BasicLimitInformation.LimitFlags&(JOB_OBJECT_LIMIT_ACTIVE_PROCESS|JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE))!=(JOB_OBJECT_LIMIT_ACTIVE_PROCESS|JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE)
       ||(actual.BasicLimitInformation.LimitFlags&(JOB_OBJECT_LIMIT_BREAKAWAY_OK|JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK)))goto done;}
    phase="resume worker";
    if(ResumeThread(pi.hThread)==(DWORD)-1)goto done;
    phase="wait worker completion";
    if(WaitForSingleObject(pi.hProcess,20000)!=WAIT_OBJECT_0){GetExitCodeProcess(pi.hProcess,&observed);goto done;}
    finished=TRUE;
    phase="observe worker result";
    if(!GetExitCodeProcess(pi.hProcess,&observed))goto done;
    networkTimeout=observed==((DWORD)IRON_EXPECTED|0x80000000UL);
    if(observed!=(DWORD)IRON_EXPECTED&&!networkTimeout)goto done;
    phase="verify no worker connection reached listener";
    {fd_set reads;struct timeval tv={0,0};FD_ZERO(&reads);FD_SET(listener,&reads);
     if(select(0,&reads,NULL,NULL,&tv)!=0)goto done;}
    phase="verify listener after worker and fresh SID exemption";
    if(!positive_control(listener,&addr)||!no_loopback_exemption(sid))goto done;
    phase="success";
done:
    if(!err&&strcmp(phase,"success")!=0)err=GetLastError();
    if(h)CloseHandle(h);
    if(started){
        if(!finished){TerminateProcess(pi.hProcess,WORKFAIL);WaitForSingleObject(pi.hProcess,2000);}
        CloseHandle(pi.hThread);CloseHandle(pi.hProcess);
    }
    if(job)CloseHandle(job);
    if(workerLock)CloseHandle(workerLock);
    if(attr_init)DeleteProcThreadAttributeList(attr);
    if(attr)HeapFree(GetProcessHeap(),0,attr);
    if(listener!=INVALID_SOCKET)closesocket(listener);if(ws)WSACleanup();
    if(profile_created&&DeleteAppContainerProfile(profile)!=S_OK)cleanup=FALSE;
    if(sid)FreeSid(sid);
    if(folder_created){if(exe[0]&&!DeleteFileW(exe))cleanup=FALSE;if(!RemoveDirectoryW(folder))cleanup=FALSE;}
    if(canary_created&&!DeleteFileW(canary))cleanup=FALSE;
    if(strcmp(phase,"success")!=0||!cleanup){
       fprintf(stderr,"IRON sandbox refused at %s error=%lu workerExit=%lu cleanup=%s\n",phase,(unsigned long)err,(unsigned long)observed,cleanup?"true":"false");
       return REFUSE;
    }
    printf("{\"status\":\"sandboxed\",\"result\":%lu,\"appContainer\":true,\"capabilityCount\":0,\"jobVerified\":true,\"dynamicCodeBlocked\":true,\"singleProcessJob\":true,\"jobBreakawayBlocked\":true,\"workerJobPolicyVerified\":true,\"privateCanaryDenied\":true,\"loopbackAttempt\":\"%s\",\"loopbackPositiveControlBeforeAfter\":true,\"freshSidNoLoopbackExemption\":true,\"noWorkerConnection\":true,\"childSpawnDenied\":true,\"breakawaySpawnDenied\":true,\"cleanup\":true,\"supervisorTrusted\":true}\n",(unsigned long)(observed&0x3fffffffUL),networkTimeout?"timeout-no-connection":"WSAEACCES");
    return 0;
}
