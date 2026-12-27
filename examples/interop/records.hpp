namespace counters {
struct Score { int good; int bad; };
int diff(Score value) noexcept;
int positive(int id, int (*check)(int)) noexcept;
}
