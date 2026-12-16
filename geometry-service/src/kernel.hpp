#pragma once
// Open CASCADE modeling ops behind the protocol. Mirrors
// packages/geometry-wasm/src/service.ts op for op, including generated names.
#include <functional>
#include <map>
#include <memory>
#include <stdexcept>
#include <string>

#include <nlohmann/json.hpp>
#include <BRepPrimAPI_MakeSweep.hxx>
#include <TopoDS_Face.hxx>
#include <TopoDS_Shape.hxx>

#include "naming.hpp"

namespace sparrow {

/// A failure with a protocol error code.
struct ServiceError : std::runtime_error {
  std::string code;
  ServiceError(std::string c, const std::string& message)
      : std::runtime_error(message), code(std::move(c)) {}
};

class Kernel {
 public:
  nlohmann::json extrude(const nlohmann::json& req);
  nlohmann::json revolve(const nlohmann::json& req);
  nlohmann::json fuse(const nlohmann::json& req);
  nlohmann::json cut(const nlohmann::json& req);
  nlohmann::json fillet(const nlohmann::json& req);
  nlohmann::json chamfer(const nlohmann::json& req);
  nlohmann::json shell(const nlohmann::json& req);
  nlohmann::json tessellate(const nlohmann::json& req);
  nlohmann::json measure(const nlohmann::json& req);
  nlohmann::json exportShape(const nlohmann::json& req);
  nlohmann::json release(const nlohmann::json& req);
  static std::string version();

 private:
  struct Kept {
    TopoDS_Shape shape;
    Names faces;
  };
  nlohmann::json sweep(
      const nlohmann::json& profile, const std::string& name, double shift,
      const std::function<std::unique_ptr<BRepPrimAPI_MakeSweep>(const TopoDS_Face&)>& make);
  nlohmann::json edgeOp(const nlohmann::json& req);
  const Kept& get(const nlohmann::json& id) const;
  std::string keep(TopoDS_Shape shape, Names faces);

  std::map<std::string, Kept> shapes_;
  int next_ = 1;
};

}  // namespace sparrow
