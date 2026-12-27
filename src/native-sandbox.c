/* Freestanding x86-64 Linux runtime. No libc/dynamic loader and no source
   effects. Calls before the filter are only fixed sandbox setup (and a
   getpid control for the self-test). stdout/stderr are inherited channels.
   The OS, compiler and loading/host environment remain trusted. */
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <linux/prctl.h>
#include <asm/unistd.h>
#include <stddef.h>

#ifndef IRON_ENTRY
#error IRON_ENTRY required
#endif
#ifndef IRON_LO
#error IRON_LO required
#endif
#ifndef IRON_HI
#error IRON_HI required
#endif
#ifndef IRON_MANIFEST_BYTES
#error IRON_MANIFEST_BYTES required
#endif
extern int IRON_ENTRY(int);

/* The deterministic verifier hashes the complete ELF with just this section
   zeroed, then checks the embedded manifest and exact rebuilt bytes. */
__attribute__((used,section(".iron.manifest"),aligned(16)))
const unsigned char iron_embedded_manifest[IRON_MANIFEST_BYTES]={0};

static inline long sys6(long n,long a,long b,long c,long d,long e,long f) {
  register long r10 __asm__("r10")=d;
  register long r8 __asm__("r8")=e;
  register long r9 __asm__("r9")=f;
  long result;
  __asm__ volatile("syscall":"=a"(result):"a"(n),"D"(a),"S"(b),"d"(c),"r"(r10),"r"(r8),"r"(r9):"rcx","r11","memory");
  return result;
}
static long sys0(long n){return sys6(n,0,0,0,0,0,0);}
static long write2(long fd,const char *s,unsigned long length) {
  return sys6(__NR_write,fd,(long)s,(long)length,0,0,0);
}
#define SAY(fd,msg) write2((fd),(msg),sizeof(msg)-1)
static __attribute__((noreturn)) void finish(int code) {
  sys6(__NR_exit,code,0,0,0,0,0);
  /* If exit were blocked, fail with an instruction trap, never compute. */
  __asm__ volatile("ud2");
  __builtin_unreachable();
}
static const struct sock_filter instructions[]={
  BPF_STMT(BPF_LD|BPF_W|BPF_ABS,offsetof(struct seccomp_data,arch)),
  BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,AUDIT_ARCH_X86_64,1,0),
  BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_KILL_PROCESS),
  BPF_STMT(BPF_LD|BPF_W|BPF_ABS,offsetof(struct seccomp_data,nr)),
  BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,__NR_exit,8,0),
  BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,__NR_exit_group,7,0),
  BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,__NR_write,0,5),
  BPF_STMT(BPF_LD|BPF_W|BPF_ABS,offsetof(struct seccomp_data,args[0])+4),
  BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,0,0,3),
  BPF_STMT(BPF_LD|BPF_W|BPF_ABS,offsetof(struct seccomp_data,args[0])),
  BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,1,2,0),
  BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,2,1,0),
  BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ERRNO|1), /* EPERM */
  BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ALLOW)
};
static int enforce(void) {
  struct sock_fprog prog={sizeof(instructions)/sizeof(instructions[0]),(struct sock_filter *)instructions};
  if(sys6(__NR_prctl,PR_SET_NO_NEW_PRIVS,1,0,0,0,0)!=0)return 0;
  if(sys6(__NR_prctl,PR_GET_NO_NEW_PRIVS,0,0,0,0,0)!=1)return 0;
  return sys6(__NR_seccomp,SECCOMP_SET_MODE_FILTER,0,(long)&prog,0,0,0)==0;
}
static int same(const char *a,const char *b) {
  while(*a&&*a==*b){++a;++b;}return *a==*b;
}
static int parse(const char *s,int *out) {
  long n=0;int sign=1;
  if(*s=='-'){sign=-1;++s;}
  if(!*s)return 0;
  for(;*s;++s){
    if(*s<'0'||*s>'9'||n>214748364)return 0;
    n=n*10+(*s-'0');
    if(n>2147483648L)return 0;
  }
  n*=sign;
  if(n<(long)IRON_LO||n>(long)IRON_HI)return 0;
  *out=(int)n;return 1;
}
static int output(int value) {
  char buf[16];unsigned int n=value<0?(unsigned int)(-(long)value):(unsigned int)value;
  unsigned int p=sizeof(buf);buf[--p]='\n';
  do{buf[--p]=(char)('0'+n%10);n/=10;}while(n);
  if(value<0)buf[--p]='-';
  return write2(1,buf+p,sizeof(buf)-p)==(long)(sizeof(buf)-p);
}
static __attribute__((noreturn)) void probe(long before_pid) {
  /* Harmless synthetic probes only. No real file is read/created; no connect. */
  long pid=sys0(__NR_getpid);
  long file=sys6(__NR_openat,-100,(long)"/__iron_sandbox_probe_nonexistent__",0,0,0,0);
  long socket=sys6(__NR_socket,2,1,0,0,0,0);
  long write_bad=sys6(__NR_write,9,(long)"",0,0,0,0);
  if(before_pid<=0||pid!=-1||file!=-1||socket!=-1||write_bad!=-1){
    SAY(2,"IRON sandbox probe failed; no calculation released\n");finish(125);
  }
  SAY(1,"IRON sandbox enforced: getpid/openat/socket/write(fd=9) denied EPERM\n");finish(0);
}
__attribute__((used,noinline,noreturn)) void iron_sandbox_entry(unsigned long *stack) {
  /* Fixed syscall control confirms this policy adds a real restriction over
     the inherited kernel environment. No user source runs before enforcement. */
  long before_pid=sys0(__NR_getpid);
  if(!enforce()){SAY(2,"IRON sandbox enforcement unavailable\n");finish(125);}
  unsigned long argc=stack[0];char **argv=(char **)(stack+1);
  if(argc==2&&same(argv[1],"--self-test"))probe(before_pid);
  int x;
  if(argc!=2||!parse(argv[1],&x)){SAY(2,"Expected one integer inside the certified domain\n");finish(64);}
  if(!output(IRON_ENTRY(x)))finish(74);
  finish(0);
}
/* Preserve the original Linux process-stack pointer and follow SysV call
   alignment before entering the C function. No register or libc startup. */
__asm__(".global _start\n.type _start,@function\n_start:\nmov %rsp,%rdi\nandq $-16,%rsp\ncall iron_sandbox_entry\nud2\n");
