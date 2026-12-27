#include "overload.hpp"
std::int64_t foundry::wide(std::int64_t a, std::int16_t b) noexcept {
  return a+b;
}
std::int32_t foundry::ambiguous(std::int32_t value) noexcept { return value; }
std::int64_t foundry::ambiguous(std::int64_t value) noexcept { return value; }
std::int64_t foundry::may_throw(std::int64_t value) { return value; }
