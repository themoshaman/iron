/* Lean bounded integer fn, no CRT, proof, seccomp, or trace serialization. */
static long syscall3(long n,long a,long b,long c) {
  long r; __asm__ volatile("syscall":"=a"(r):"a"(n),"D"(a),"S"(b),"d"(c):"rcx","r11","memory");return r;
}
static __attribute__((noreturn)) void quit(int s){syscall3(60,s,0,0);__builtin_unreachable();}
static __attribute__((noreturn)) void trap(int line,int column,const long long *input){(void)line;(void)column;(void)input;quit(70);}
static int whitespace(unsigned char x){return x==' '||(x>=9&&x<=13);}
static int parse(const char *p,long long lo,long long hi,long long *out){
  unsigned long v=0;while(whitespace(*p))++p;
  int neg=*p=='-';if(neg||*p=='+')++p;
  if(*p<'0'||*p>'9')return 0;
  while(*p>='0'&&*p<='9'){unsigned d=(unsigned)(*p++-'0');if(v>(2147483648UL-d)/10)return 0;v=v*10+d;}
  if(*p||v>(neg?2147483648UL:2147483647UL))return 0;
  long x=neg?-(long)v:(long)v;if(x<lo||x>hi)return 0;*out=x;return 1;
}
static void output(long long r){
  unsigned long v=r<0?(unsigned long)-r:(unsigned long)r;
  char b[24];char *end=b+sizeof(b),*p=end;*--p='\n';
  do{*--p=(char)('0'+v%10);v/=10;}while(v);
  if(r<0)*--p='-';while(p<end){long n=syscall3(1,1,(long)p,end-p);if(n==-4)continue;if(n<=0)quit(74);p+=n;}
}
