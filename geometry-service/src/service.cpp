#include "service.hpp"

#include <exception>
#include <string>
#include <string_view>

#include "validate.hpp"
#ifdef SPARROW_HAS_OCCT
#include <Standard_Failure.hxx>

#include "kernel.hpp"
#endif

namespace sparrow {
namespace {

using nlohmann::json;

json ok(const json& id, json result) {
  return {{"v", kProtocolVersion}, {"id", id}, {"ok", true}, {"result", std::move(result)}};
}

json fail(const json& id, std::string_view code, std::string_view message) {
  return {{"v", kProtocolVersion},
          {"id", id},
          {"ok", false},
          {"error", {{"code", code}, {"message", message}}}};
}

}  // namespace

struct Service::Impl {
#ifdef SPARROW_HAS_OCCT
  Kernel kernel;
#endif
};

Service::Service() : impl_(std::make_unique<Impl>()) {}
Service::~Service() = default;

bool Service::hasKernel() {
#ifdef SPARROW_HAS_OCCT
  return true;
#else
  return false;
#endif
}

json Service::handle(const json& envelope) {
  const json id = envelope.is_object() && envelope.contains("id") ? envelope["id"] : json(nullptr);
  try {
    if (!envelope.is_object() || !envelope.contains("v") || !envelope.contains("req") ||
        !envelope["req"].is_object())
      return fail(id, "BAD_REQUEST", "envelope must be {v, id, req}");
    if (envelope["v"] != kProtocolVersion)
      return fail(id, "VERSION_MISMATCH",
                  "service speaks protocol " + std::to_string(kProtocolVersion));

    const json& req = envelope["req"];
    if (auto problem = validateRequest(req)) return fail(id, "BAD_REQUEST", *problem);
    const auto op = req["op"].get<std::string>();

    if (op == "hello") {
#ifdef SPARROW_HAS_OCCT
      return ok(id, {{"protocolVersion", kProtocolVersion},
                     {"service", "sparrowcad-geometry-native"},
                     {"kernel", "occt " + Kernel::version()},
                     {"ops", {"hello", "extrude", "revolve", "loft", "sweep", "fuse", "cut", "fillet", "chamfer", "shell", "draft", "offset", "defeature", "align", "thread", "bulge", "hole",
                              "compose", "import", "move", "reflect", "project", "tessellate", "measure", "distance",
                              "thickness", "export", "release"}}});
#else
      return ok(id, {{"protocolVersion", kProtocolVersion},
                     {"service", "sparrowcad-geometry-native"},
                     {"kernel", "none"},
                     {"ops", json::array({"hello"})}});
#endif
    }
#ifdef SPARROW_HAS_OCCT
    try {
      auto& k = impl_->kernel;
      if (op == "extrude") return ok(id, k.extrude(req));
      if (op == "revolve") return ok(id, k.revolve(req));
      if (op == "loft") return ok(id, k.loft(req));
      if (op == "sweep") return ok(id, k.sweepAlong(req));
      if (op == "fuse") return ok(id, k.fuse(req));
      if (op == "cut") return ok(id, k.cut(req));
      if (op == "fillet") return ok(id, k.fillet(req));
      if (op == "chamfer") return ok(id, k.chamfer(req));
      if (op == "shell") return ok(id, k.shell(req));
      if (op == "draft") return ok(id, k.draft(req));
      if (op == "offset") return ok(id, k.offset(req));
      if (op == "defeature") return ok(id, k.defeature(req));
      if (op == "align") return ok(id, k.align(req));
      if (op == "thread") return ok(id, k.thread(req));
      if (op == "bulge") return ok(id, k.bulge(req));
      if (op == "hole") return ok(id, k.hole(req));
      if (op == "compose") return ok(id, k.compose(req));
      if (op == "import") return ok(id, k.importStep(req));
      if (op == "move") return ok(id, k.move(req));
      if (op == "reflect") return ok(id, k.reflect(req));
      if (op == "project") return ok(id, k.project(req));
      if (op == "tessellate") return ok(id, k.tessellate(req));
      if (op == "measure") return ok(id, k.measure(req));
      if (op == "distance") return ok(id, k.distance(req));
      if (op == "thickness") return ok(id, k.thickness(req));
      if (op == "export") return ok(id, k.exportShape(req));
      if (op == "release") return ok(id, k.release(req));
    } catch (const ServiceError& e) {
      return fail(id, e.code, e.what());
    } catch (const Standard_Failure& e) {
      return fail(id, "CONSTRUCTION_FAILED", e.GetMessageString());
    }
#endif
    return fail(id, "UNSUPPORTED", op + " needs a native service built with Open CASCADE");
  } catch (const std::exception& e) {
    return fail(id, "INTERNAL", e.what());
  }
}

}  // namespace sparrow
