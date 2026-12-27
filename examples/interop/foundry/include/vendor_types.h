#ifndef VENDOR_TYPES
#define VENDOR_TYPES
#include <stdint.h>
#include <stdbool.h>
typedef struct {
    int8_t delta;
    uint16_t copies;
    int64_t base;
} FoundryRecord;
#endif
