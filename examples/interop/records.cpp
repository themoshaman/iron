#include "records.hpp"
#include <climits>
int counters::diff(Score s) noexcept {
    long long n = (long long)s.good - s.bad;
    return n > INT_MAX ? INT_MAX : n < INT_MIN ? INT_MIN : (int)n;
}
int counters::positive(int id, int (*check)(int)) noexcept { return check(id); }
