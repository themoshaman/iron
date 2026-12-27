#include "queue.h"
#include <string.h>
int bytes(const char *label){return (int)strlen(label);}
int completed(Stats jobs){return jobs.complete;}
int waiting(const Stats *jobs){return jobs->queued>2147483647u ? -1 : (int)jobs->queued;}
int filter_job(int id, int (*predicate)(int)){return predicate(id);}
