#pragma once

#include <nlohmann/json.hpp>

namespace sparrow {

/// Must match PROTOCOL_VERSION in packages/protocol/src/messages.ts.
inline constexpr int kProtocolVersion = 1;

/// Handles one request envelope {v, id, req} and returns the response
/// envelope {v, id, ok, result | error}. Never throws.
nlohmann::json handle(const nlohmann::json& envelope);

}  // namespace sparrow
