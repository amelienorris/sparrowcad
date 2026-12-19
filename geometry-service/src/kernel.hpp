#pragma once
// Open CASCADE modeling ops behind the protocol. Mirrors
// packages/geometry-wasm/src/service.ts op for op, including generated names.
#include <functional>
#include <map>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>
#include <BRepPrimAPI_MakeSweep.hxx>
#include <TopoDS_Face.hxx>
#include <TopoDS_Shape.hxx>
#include <gp_Pnt.hxx>
#include <gp_Vec.hxx>

#include "naming.hpp"

namespace sparrow {

/// A failure with a protocol error code.
struct ServiceError : std::runtime_error {
  std::string code;
  ServiceError(std::string c, const std::string& message)
      : std::runtime_error(message), code(std::move(c)) {}
};

/// How far a hole's drill reaches back past its start (HOLE_LEAD in the
/// protocol).
constexpr double kHoleLead = 1;

/// A placed 2D frame: origin, in-plane u and v, and normal.
struct Frame {
  gp_Pnt o;
  gp_Vec u, v, n;
};

class Kernel {
 public:
  nlohmann::json extrude(const nlohmann::json& req);
  nlohmann::json revolve(const nlohmann::json& req);
  nlohmann::json loft(const nlohmann::json& req);
  nlohmann::json draft(const nlohmann::json& req);
  nlohmann::json thread(const nlohmann::json& req);
  nlohmann::json bulge(const nlohmann::json& req);
  nlohmann::json sweepAlong(const nlohmann::json& req);
  nlohmann::json fuse(const nlohmann::json& req);
  nlohmann::json cut(const nlohmann::json& req);
  nlohmann::json fillet(const nlohmann::json& req);
  nlohmann::json chamfer(const nlohmann::json& req);
  nlohmann::json shell(const nlohmann::json& req);
  nlohmann::json hole(const nlohmann::json& req);
  nlohmann::json compose(const nlohmann::json& req);
  nlohmann::json importStep(const nlohmann::json& req);
  nlohmann::json move(const nlohmann::json& req);
  nlohmann::json offset(const nlohmann::json& req);
  nlohmann::json defeature(const nlohmann::json& req);
  nlohmann::json align(const nlohmann::json& req);
  nlohmann::json reflect(const nlohmann::json& req);
  nlohmann::json project(const nlohmann::json& req);
  nlohmann::json tessellate(const nlohmann::json& req);
  nlohmann::json measure(const nlohmann::json& req);
  nlohmann::json distance(const nlohmann::json& req);
  nlohmann::json thickness(const nlohmann::json& req);
  nlohmann::json exportShape(const nlohmann::json& req);
  nlohmann::json release(const nlohmann::json& req);
  static std::string version();

 private:
  struct Kept {
    TopoDS_Shape shape;
    Names faces;
  };
  Kept sweep(const std::vector<nlohmann::json>& loops, const Frame& frame, const std::string& name,
             const std::function<std::unique_ptr<BRepPrimAPI_MakeSweep>(const TopoDS_Face&)>& make);
  /// Unifies split faces afterwards unless `simplify` is off: on helical faces that can take minutes.
  Kept cutAll(const Kept& body, const std::vector<Kept>& tools, bool simplify = true);
  nlohmann::json edgeOp(const nlohmann::json& req);
  const Kept& get(const nlohmann::json& id) const;
  std::string keep(TopoDS_Shape shape, Names faces);

  std::map<std::string, Kept> shapes_;
  int next_ = 1;
};

}  // namespace sparrow
