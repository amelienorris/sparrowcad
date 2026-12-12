#pragma once

#include <memory>

#include <nlohmann/json.hpp>

namespace sparrow {

/// Must match PROTOCOL_VERSION in packages/protocol/src/messages.ts.
inline constexpr int kProtocolVersion = 1;

/// The geometry service. Holds the shapes behind the ShapeIds it hands out.
class Service {
 public:
  Service();
  ~Service();
  Service(const Service&) = delete;
  Service& operator=(const Service&) = delete;

  /// Handles one request envelope {v, id, req} and returns the response
  /// envelope {v, id, ok, result | error}. Never throws.
  nlohmann::json handle(const nlohmann::json& envelope);

  /// True when built with Open CASCADE (SPARROW_WITH_OCCT).
  static bool hasKernel();

 private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

}  // namespace sparrow
