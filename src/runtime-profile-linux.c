/* Lean Linux x86-64 kernel: no libc, loader, heap, proof, GPU or network runtime.
 * Preserve decimal argv input and newline-terminated result; fail closed on parse. */
#ifndef IRON_KERNEL
#error kernel required
#endif
extern int IRON_KERNEL(int);
static long syscall3(long n,long a,long b,long c) {
  long r; __asm__ volatile("syscall":"=a"(r):"a"(n),"D"(a),"S"(b),"d"(c):"rcx","r11","memory");return r;
}
static __attribute__((noreturn)) void quit(int s){syscall3(60,s,0,0);__builtin_unreachable();}
static int whitespace(unsigned char x){return x==' '||(x>=9&&x<=13);}
static int parse(const char *p,int *out){
  unsigned long v=0;
  while(whitespace(*p))++p;
  int neg=*p=='-';if(neg||*p=='+')++p;
  if(*p<'0'||*p>'9')return 0;
  while(*p>='0'&&*p<='9'){
    unsigned d=(unsigned)(*p++-'0');
    if(v>(2147483648UL-d)/10)return 0;
    v=v*10+d;
  }
  if(*p||v>(neg?2147483648UL:2147483647UL))return 0;
  long x=neg?-(long)v:(long)v;
  if(x<(long)IRON_LO||x>(long)IRON_HI)return 0;
  *out=(int)x;return 1;
}
__attribute__((used,noreturn)) static void iron_entry(unsigned long *stack){
  if(stack[0]!=2)quit(64);
  int x;if(!parse((const char *)stack[2],&x))quit(64);
  long r=(long)IRON_KERNEL(x);unsigned long v=r<0?(unsigned long)-r:(unsigned long)r;
  char b[18];char *end=b+sizeof(b),*p=end;*--p='\n';
  do{*--p=(char)('0'+v%10);v/=10;}while(v);
  if(r<0)*--p='-';
  while(p<end){long n=syscall3(1,1,(long)p,end-p);if(n==-4)continue;if(n<=0)quit(74);p+=n;}
  quit(0);
}
__asm__(".global _start\n.type _start,@function\n_start:\nmov %rsp,%rdi\nandq $-16,%rsp\ncall iron_entry\nud2\n");
