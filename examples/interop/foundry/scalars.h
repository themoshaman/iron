#include <vendor_types.h>
#ifndef FOUNDRY_OFFSET
#error define FOUNDRY_OFFSET
#endif
int64_t wide_add(int64_t input, uint16_t copies, bool positive);
uint64_t outside_safe(void);
int64_t summarize(FoundryRecord record);
int16_t borrowed_compare(const char *left, const char *right, uint16_t maximum);
int mutate(char *buffer);
const char *retained(void);
double fraction(double x);
int variadic(int argc, ...);
