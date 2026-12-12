#include "service.hpp"

#include <array>
#include <exception>
#include <string>
#include <string_view>

namespace sparrow {
namespace {

using nlohmann::json;

constexpr std::array<std::string_view, 8> kKnownOps = {
    "hello", "extrude", "fuse", "fillet", "tessellate", "measure", "export", "release"};

json ok(const json& id, json result) {
  return {{"v", kProtocolVersion}, {"id", id}, {"ok", true}, {"result", std::move(result)}};
}

json fail(const json& id, std::string_view code, std::string_view message) {
  return {{"v", kProtocolVersion},
          {"id", id},
          {"ok", false},
          {"error", {{"code", code}, {"message", message}}}};
}

bool known(std::string_view op) {
  for (auto k : kKnownOps)
    if (k == op) return true;
  return false;
}

}  // namespace

json handle(const json& envelope) {
  const json id = envelope.contains("id") ? envelope["id"] : json(nullptr);
  try {
    if (!envelope.is_object() || !envelope.contains("v") || !envelope.contains("req") ||
        !envelope["req"].is_object())
      return fail(id, "BAD_REQUEST", "envelope must be {v, id, req}");
    if (envelope["v"] != kProtocolVersion)
      return fail(id, "VERSION_MISMATCH",
                  "service speaks protocol " + std::to_string(kProtocolVersion));

    const json& req = envelope["req"];
    if (!req.contains("op") || !req["op"].is_string())
      return fail(id, "BAD_REQUEST", "request must be an object with an op");
    const auto op = req["op"].get<std::string>();

    if (op == "hello") {
      return ok(id, {{"protocolVersion", kProtocolVersion},
                     {"service", "sparrowcad-geometry-native"},
                     {"kernel", "none"},
                     {"ops", json::array({"hello"})}});
    }
    if (known(op))
      return fail(id, "UNSUPPORTED", op + " is not in the native service yet");
    return fail(id, "BAD_REQUEST", "unknown op \"" + op + "\"");
  } catch (const std::exception& e) {
    return fail(id, "INTERNAL", e.what());
  }
}

}  // namespace sparrow
