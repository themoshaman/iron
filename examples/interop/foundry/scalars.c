#include "scalars.h"
#include <string.h>
int64_t wide_add(int64_t input, uint16_t copies, bool positive) {
    return input + (positive ? copies : -((int64_t)copies)) + FOUNDRY_OFFSET;
}
uint64_t outside_safe(void) { return UINT64_C(9007199254740992); }
int64_t summarize(FoundryRecord record) { return record.delta + record.copies + record.base; }
int16_t borrowed_compare(const char *left, const char *right, uint16_t maximum) {
    int cmp = strncmp(left, right, maximum);
    return (cmp > 0) - (cmp < 0);
}
int mutate(char *buffer) { return buffer ? 1 : 0; }
const char *retained(void) { return "out"; }
double fraction(double x) { return x/2; }
int variadic(int argc, ...) { return argc; }
