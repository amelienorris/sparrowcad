#pragma once
#include <optional>
#include <string>

#include <nlohmann/json.hpp>

namespace sparrow {

/// Mirrors validateRequest in packages/protocol/src/validate.ts: returns an
/// error message, or nothing when the request is well formed.
std::optional<std::string> validateRequest(const nlohmann::json& req);

}  // namespace sparrow
