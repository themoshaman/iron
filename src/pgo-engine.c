/* Cooperative native safe-point engine. Only the embedding thread changes
   state or the function pointer. The background compiler never enters this
   address space. Profiling counters and accumulated state live in this C
   object (not in the Python control shell). */
#define _POSIX_C_SOURCE 200809L
#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <stdatomic.h>
#include <time.h>
typedef int64_t (*kernel_fn)(int64_t);
#define API __attribute__((visibility("default")))
#define MAX_DOMAIN 16384
#define MAX_RECENT 2048
#define MAX_BATCH 16384
#define MAX_CALLS UINT64_C(1000000)
static _Atomic(kernel_fn) active;
static kernel_fn previous;
static uint64_t histogram[MAX_DOMAIN],calls;
static int64_t lo,hi,total,recent[MAX_RECENT];
static uint64_t revision;
static int initialized;
API int pgo_init(int64_t low,int64_t high,kernel_fn baseline){
 if(initialized||!baseline||high<low||(__int128)high-low>=MAX_DOMAIN)return 0;
 lo=low;hi=high;atomic_store_explicit(&active,baseline,memory_order_release);initialized=1;return 1;
}
API int pgo_batch(const int64_t *xs,size_t n,int64_t *out){
 if(!initialized||!xs||!out||!n||n>MAX_BATCH||n>MAX_CALLS-calls)return 0;
 /* Validate first. An invalid input cannot partially change live state. */
 for(size_t i=0;i<n;i++)if(xs[i]<lo||xs[i]>hi)return 0;
 kernel_fn f=atomic_load_explicit(&active,memory_order_acquire);
 __int128 sum=total;
 for(size_t i=0;i<n;i++){
  out[i]=f(xs[i]);if(out[i]==INT64_MIN)return 0;
  sum+=out[i];
  if(sum>INT64_MAX||sum<INT64_MIN)return 0;
 }
 /* Commit exact native state and observed input profile after computation. */
 for(size_t i=0;i<n;i++){
  histogram[(size_t)(xs[i]-lo)]++;
  recent[(calls+i)%MAX_RECENT]=xs[i];
 }
 calls+=n;total=(int64_t)sum;return 1;
}
API uint64_t pgo_calls(void){return calls;}
API int64_t pgo_total(void){return total;}
API uint64_t pgo_revision(void){return revision;}
API int pgo_can_rollback(void){return previous!=NULL;}
API int pgo_publish(kernel_fn candidate){
 if(!initialized||!candidate||candidate==atomic_load_explicit(&active,memory_order_acquire)||previous)return 0;
 previous=atomic_exchange_explicit(&active,candidate,memory_order_acq_rel);
 revision++;return 1;
}
API int pgo_rollback(void){
 if(!previous)return 0;
 atomic_store_explicit(&active,previous,memory_order_release);
 previous=NULL;revision++;return 1;
}
API size_t pgo_histogram(uint64_t *out,size_t capacity){
 size_t n=initialized?(size_t)(hi-lo+1):0;
 if(!n||!out||capacity<n)return 0;
 memcpy(out,histogram,n*sizeof(uint64_t));return n;
}
API size_t pgo_recent(int64_t *out,size_t capacity){
 size_t n=calls<MAX_RECENT?(size_t)calls:MAX_RECENT;
 if(!out||capacity<n)return 0;
 for(size_t i=0;i<n;i++)out[i]=recent[(calls-n+i)%MAX_RECENT];
 return n;
}
/* Native throughput canary. All inputs are prevalidated; checksum output
   prevents dead-code elimination and is independently matched across versions.
   Absolutely no mutation of the live counters/profile. */
API uint64_t pgo_measure(kernel_fn f,const int64_t *xs,size_t n,size_t loops,uint64_t *checksum){
 if(!initialized||!f||!xs||!checksum||!n||n>MAX_RECENT||!loops||loops>65536)return 0;
 for(size_t i=0;i<n;i++)if(xs[i]<lo||xs[i]>hi)return 0;
 struct timespec a,b;
 uint64_t sum=0;
 if(clock_gettime(CLOCK_MONOTONIC,&a))return 0;
 for(size_t k=0;k<loops;k++)for(size_t i=0;i<n;i++)sum+=(uint64_t)f(xs[i]);
 if(clock_gettime(CLOCK_MONOTONIC,&b))return 0;
 *checksum=sum;
 return (uint64_t)((b.tv_sec-a.tv_sec)*INT64_C(1000000000)+b.tv_nsec-a.tv_nsec);
}
