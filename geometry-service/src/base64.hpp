#pragma once
// Binary fields cross the stdio transport as {"$bytes": "<base64>", "type": "f32" | "u32" | "u8"}.
#include <cstdint>
#include <cstring>
#include <string>
#include <string_view>
#include <vector>

#include <nlohmann/json.hpp>

namespace sparrow {

inline std::string base64(const void* data, std::size_t size) {
  static constexpr char kTable[] =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const auto* p = static_cast<const std::uint8_t*>(data);
  std::string out;
  out.reserve((size + 2) / 3 * 4);
  std::size_t i = 0;
  for (; i + 2 < size; i += 3) {
    const std::uint32_t n = (p[i] << 16) | (p[i + 1] << 8) | p[i + 2];
    out += kTable[(n >> 18) & 63];
    out += kTable[(n >> 12) & 63];
    out += kTable[(n >> 6) & 63];
    out += kTable[n & 63];
  }
  if (i + 1 == size) {
    const std::uint32_t n = p[i] << 16;
    out += kTable[(n >> 18) & 63];
    out += kTable[(n >> 12) & 63];
    out += "==";
  } else if (i + 2 == size) {
    const std::uint32_t n = (p[i] << 16) | (p[i + 1] << 8);
    out += kTable[(n >> 18) & 63];
    out += kTable[(n >> 12) & 63];
    out += kTable[(n >> 6) & 63];
    out += '=';
  }
  return out;
}

/** Wraps a typed array for JSON. Assumes a little-endian host, like every target we ship. */
template <typename T>
nlohmann::json bytes(const std::vector<T>& v, std::string_view type) {
  return {{"$bytes", base64(v.data(), v.size() * sizeof(T))}, {"type", type}};
}

}  // namespace sparrow
