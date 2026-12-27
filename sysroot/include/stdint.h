#ifndef IRON_ABI_STDINT_H
#define IRON_ABI_STDINT_H
/* Freestanding kernel ABI subset. */
typedef signed int int32_t;
typedef unsigned int uint32_t;
#if defined(__SIZEOF_INT__) && __SIZEOF_INT__ != 4
#error IRON kernel ABI requires 32-bit int
#endif
#define INT32_MAX 2147483647
#define INT32_MIN (-2147483647 - 1)
#define UINT32_MAX 4294967295U
#endif
