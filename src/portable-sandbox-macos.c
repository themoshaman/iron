/* Experimental macOS startup Seatbelt adapter. Cross-build only until tested
 * on actual macOS. Deprecated sandbox_init may be unavailable; refuse rather
 * than run unenforced. */
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <netinet/in.h>
#ifndef IRON_KERNEL
#define IRON_KERNEL iron_score
#endif
#ifndef IRON_INPUT
#define IRON_INPUT 5
#endif
extern int32_t IRON_KERNEL(int32_t);
typedef int (*init_fn)(const char*, uint64_t, char**);
typedef void (*free_fn)(char*);
static int deny(int e) {return e==EPERM||e==EACCES;}
int main(int argc,char **argv) {
    if(argc!=3) return 125; /* caller-supplied synthetic file and loopback port only */
    char *end=NULL;long port=strtol(argv[2],&end,10);
    if(!end||*end||port<1||port>65535)return 125;
    int f=open(argv[1],O_RDONLY|O_NOFOLLOW);
    if(f<0)return 125;close(f);
    void *lib=dlopen("/usr/lib/libsandbox.1.dylib",RTLD_NOW|RTLD_LOCAL);
    if(!lib)return 125;
    init_fn init=(init_fn)dlsym(lib,"sandbox_init");
    free_fn release=(free_fn)dlsym(lib,"sandbox_free_error");
    if(!init||!release)return 125;
    char *message=NULL;
    /* No file, network, process creation, or IPC grant. Runtime startup has
     * already loaded libraries; only trusted pure calculation and inherited
     * output descriptor are used after initialization. */
    const char *policy="(version 1) (deny default) (allow process-info* (target self))";
    if(init(policy,0,&message)!=0){if(message)release(message);return 125;}
    f=open(argv[1],O_RDONLY|O_NOFOLLOW);
    if(f>=0){close(f);return 125;}if(!deny(errno))return 125;
    int sock=socket(AF_INET,SOCK_STREAM,0),net_denied=0;
    if(sock<0)net_denied=deny(errno);
    else {
        struct sockaddr_in a={0};a.sin_family=AF_INET;a.sin_port=htons((uint16_t)port);a.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
        int rc=connect(sock,(struct sockaddr*)&a,sizeof(a));int e=errno;
        close(sock);net_denied=rc<0&&deny(e);
    }
    if(!net_denied)return 125;
    pid_t p=fork();
    if(p==0)_exit(125);
    if(p>0){waitpid(p,NULL,0);return 125;}
    if(!deny(errno))return 125;
    int32_t value=IRON_KERNEL(IRON_INPUT);
    char out[256];int n=snprintf(out,sizeof(out),"{\"status\":\"sandboxed\",\"result\":%d,\"seatbelt\":true,\"privateCanaryDenied\":true,\"loopbackConnectDenied\":true,\"childSpawnDenied\":true}\n",value);
    return n>0&&write(1,out,(size_t)n)==n?0:125;
}
