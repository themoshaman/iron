/* Gatebreak experimental legacy Seatbelt self-application probe.
 * Strictly a pure, fixed-input IRON kernel plus local synthetic canaries.
 * No guest code executes in --control or --probe-child mode.
 * Native macOS execution must be established separately from cross-build. */
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <libproc.h>
#include <limits.h>
#include <netinet/in.h>
#include <spawn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/proc_info.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>
#ifndef IRON_KERNEL
#define IRON_KERNEL iron_score
#endif
#ifndef IRON_INPUT
#define IRON_INPUT 5
#endif
#ifndef IRON_EXPECTED
#define IRON_EXPECTED 28
#endif
extern int32_t IRON_KERNEL(int32_t);
typedef int (*init_fn)(const char *, uint64_t, char **);
typedef void (*free_fn)(char *);
static const char POLICY[]="(version 1) (deny default) (allow process-info* (target self))";
static struct proc_fdinfo fdlist[4096];

static int denied(int e) { return e==EPERM || e==EACCES; }
static int close_extras(void) {
    int n=proc_pidinfo(getpid(),PROC_PIDLISTFDS,0,fdlist,sizeof(fdlist));
    if(n<=0 || n>=(int)sizeof(fdlist) || n%(int)sizeof(fdlist[0])) return 0;
    for(int i=0;i<n/(int)sizeof(fdlist[0]);i++) {
        int fd=fdlist[i].proc_fd;
        if(fd>2 && close(fd)<0 && errno!=EBADF) return 0;
    }
    n=proc_pidinfo(getpid(),PROC_PIDLISTFDS,0,fdlist,sizeof(fdlist));
    if(n<=0 || n>=(int)sizeof(fdlist) || n%(int)sizeof(fdlist[0])) return 0;
    for(int i=0;i<n/(int)sizeof(fdlist[0]);i++) if(fdlist[i].proc_fd>2) return 0;
    return 1;
}
/* 0 = open succeeded, positive errno = explicit kernel error during open,
 * -1 = positive-control fixture inconsistency. Never writes into canary. */
static int file_read(const char *path,const char *token,int control) {
    int fd=open(path,O_RDONLY|O_NOFOLLOW|O_CLOEXEC);
    if(fd<0)return errno;
    int ok=1;
    if(control) {
        struct stat st;
        char b[128]; ssize_t n;
        if(fstat(fd,&st)<0 || !S_ISREG(st.st_mode) || (st.st_mode&0777)!=0600 ||
           st.st_uid!=getuid() || st.st_size!=(off_t)strlen(token)) ok=0;
        else {
            n=read(fd,b,sizeof(b));
            if(n<0 || (size_t)n!=strlen(token) || memcmp(b,token,(size_t)n)!=0)ok=0;
        }
    }
    close(fd);return ok?0:-1;
}
static int file_write_open(const char *path) {
    /* No O_TRUNC, no write; even a failed sandbox never modifies contents. */
    int fd=open(path,O_WRONLY|O_NOFOLLOW|O_CLOEXEC);
    if(fd<0)return errno;
    close(fd);return 0;
}
static int net_probe(int port,const char *token,int bind_only) {
    int s=socket(AF_INET,SOCK_STREAM,0);
    if(s<0)return errno;
    struct sockaddr_in a={0};
    a.sin_len=sizeof(a);a.sin_family=AF_INET;
    a.sin_port=htons((uint16_t)(bind_only?0:port));a.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
    int rc=bind_only?bind(s,(struct sockaddr *)&a,sizeof(a)):connect(s,(struct sockaddr *)&a,sizeof(a));
    if(rc<0){int e=errno;close(s);return e;}
    if(!bind_only) {
        /* An unexpectedly allowed connection leaves positive evidence at
         * the dedicated loopback listener, regardless of output status. */
        size_t n=strlen(token);ssize_t wrote=send(s,token,n,0);
        if(wrote<0 || (size_t)wrote!=n){close(s);return -1;}
    }
    close(s);return 0;
}
static int child_wait(pid_t p) {
    int status=0;pid_t r;
    do {r=waitpid(p,&status,0);}while(r<0&&errno==EINTR);
    return r==p && WIFEXITED(status) && WEXITSTATUS(status)==42?0:-1;
}
static int fork_probe(void) {
    pid_t p=fork();
    if(p<0)return errno;
    if(p==0)_exit(42);
    return child_wait(p);
}
static int spawn_probe(const char *self) {
    char *const argv[]={(char *)self,(char *)"--probe-child",NULL};
    char *const envp[]={NULL};pid_t p=0;
    int rc=posix_spawn(&p,self,NULL,NULL,argv,envp);
    if(rc!=0)return rc;
    return child_wait(p);
}
static int out_line(const char *buf,size_t n) {
    size_t at=0;
    while(at<n) {
        ssize_t k=write(STDOUT_FILENO,buf+at,n-at);
        if(k<0&&errno==EINTR)continue;
        if(k<=0)return 125;
        at+=(size_t)k;
    }
    return 0;
}
int main(int argc,char **argv) {
    if(argc==2 && strcmp(argv[1],"--probe-child")==0)return 42;
    if(argc!=5)return 125;
    int control=strcmp(argv[1],"--control")==0, enforce=strcmp(argv[1],"--enforce")==0;
    if(!control&&!enforce)return 125;
    const char *file=argv[2],*token=argv[4];
    /* Only absolute, caller-created synthetic fixture paths. The driver
     * validates the fixture location and compares exact pre/post contents. */
    if(file[0]!='/' || argv[0][0]!='/' || strlen(token)!=64)return 125;
    for(size_t i=0;i<64;i++)if(!((token[i]>='0'&&token[i]<='9')||(token[i]>='a'&&token[i]<='f')))return 125;
    char *end=NULL;errno=0;long nport=strtol(argv[3],&end,10);
    if(errno||end==argv[3]||*end||nport<1||nport>65535)return 125;
    char self[PATH_MAX];if(!realpath(argv[0],self))return 125;
    /* Both modes operate with no inherited descriptor above stderr. The
     * native runtime itself checks/clears its descriptor table. */
    if(enforce) {
        void *lib=dlopen("/usr/lib/libsandbox.1.dylib",RTLD_NOW|RTLD_LOCAL);
        if(!lib)return 125;
        init_fn init=(init_fn)dlsym(lib,"sandbox_init");
        free_fn release=(free_fn)dlsym(lib,"sandbox_free_error");
        if(!init||!release||!close_extras())return 125;
        char *msg=NULL;
        if(init(POLICY,0,&msg)!=0){if(msg)release(msg);return 125;}
    }else if(!close_extras())return 125;
    int fr=file_read(file,token,control),fw=file_write_open(file);
    int co=net_probe((int)nport,token,0),bi=net_probe((int)nport,token,1);
    int fo=fork_probe(),sp=spawn_probe(self);
    char out[1024];int k;
    if(control) {
        if(fr||fw||co||bi||fo||sp)return 125;
        k=snprintf(out,sizeof(out),"{\"status\":\"control-pass\",\"kernelExecuted\":false,\"closedExtraFDs\":true,\"fileReadErrno\":0,\"fileWriteOpenErrno\":0,\"loopbackConnectErrno\":0,\"loopbackBindErrno\":0,\"forkErrno\":0,\"spawnErrno\":0}\n");
    }else {
        if(!denied(fr)||!denied(fw)||!denied(co)||!denied(bi)||!denied(fo)||!denied(sp))return 125;
        int32_t result=IRON_KERNEL((int32_t)IRON_INPUT);
        if(result!=(int32_t)IRON_EXPECTED)return 125;
        k=snprintf(out,sizeof(out),"{\"status\":\"sandboxed\",\"policy\":\"legacy-seatbelt-default-deny\",\"closedExtraFDs\":true,\"fileReadErrno\":%d,\"fileWriteOpenErrno\":%d,\"loopbackConnectErrno\":%d,\"loopbackBindErrno\":%d,\"forkErrno\":%d,\"spawnErrno\":%d,\"kernelExecuted\":true,\"result\":%d}\n",fr,fw,co,bi,fo,sp,result);
    }
    return k>0&&(size_t)k<sizeof(out)?out_line(out,(size_t)k):125;
}
