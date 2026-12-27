#include <cstdint>
namespace foundry {
std::int64_t wide(std::int64_t a, std::int16_t b) noexcept;
std::int32_t ambiguous(std::int32_t value) noexcept;
std::int64_t ambiguous(std::int64_t value) noexcept;
std::int64_t may_throw(std::int64_t value);
}
