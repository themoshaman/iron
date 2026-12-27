typedef struct { int complete; unsigned int queued; } Stats;
int bytes(const char *label);
int completed(Stats jobs);
int waiting(const Stats *jobs);
int filter_job(int id, int (*predicate)(int));
int unsafe_retained(char *input);
