#include "arithmetic.h"
int twice(int value) {
    if (value > 1073741823 || value < -1073741824) return 0;
    return 2 * value;
}
unsigned int quarter(unsigned int value) { return value / 4; }
