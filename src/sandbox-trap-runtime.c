/* Runtime tail composed after the exact native-sandbox.c policy prefix.
   Generated profile definitions provide argument bounds, prefix and compute.
   All output uses inherited stdout/stderr; no filesystem or socket is opened
   by source calculation. A deliberate trap reports the native wire format. */
static int write_all(long fd,const char *s,unsigned long n){
  while(n){long k=write2(fd,s,n);if(k<=0)return 0;s+=k;n-=(unsigned long)k;}
  return 1;
}
static int number(long fd,long long value){
  char buf[32];unsigned long long n=value<0?(unsigned long long)(-value):(unsigned long long)value;
  unsigned p=sizeof(buf);
  do{buf[--p]=(char)('0'+n%10);n/=10;}while(n);
  if(value<0)buf[--p]='-';
  return write_all(fd,buf+p,sizeof(buf)-p);
}
static int parse_trap_arg(const char *s,long long lo,long long hi,long long *out){
  long long n=0;int sign=1;
  if(*s=='-'){sign=-1;++s;}
  if(!*s)return 0;
  for(;*s;++s){
    if(*s<'0'||*s>'9'||n>214748364)return 0;
    n=n*10+(*s-'0');if(n>2147483648LL)return 0;
  }
  n*=sign;if(n<lo||n>hi)return 0;*out=n;return 1;
}
static __attribute__((noreturn)) void trap(int line,int column,const long long *input){
  int ok=write_all(2,iron_trace_prefix,sizeof(iron_trace_prefix)-1);
  for(unsigned i=0;i<IRON_ARGC&&ok;i++){
    if(i)ok=write_all(2,",",1);
    if(ok)ok=number(2,input[i]);
  }
  if(ok)ok=write_all(2,"],\"line\":",9);
  if(ok)ok=number(2,line);
  if(ok)ok=write_all(2,",\"column\":",10);
  if(ok)ok=number(2,column);
  if(ok)ok=write_all(2,"}\n",2);
  finish(ok?70:74);
}
