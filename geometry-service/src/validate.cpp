#include "validate.hpp"

#include <cmath>
#include <set>
#include <string_view>

namespace sparrow {
namespace {

using nlohmann::json;
using Err = std::optional<std::string>;

bool isNum(const json& x) { return x.is_number() && std::isfinite(x.get<double>()); }
bool isStr(const json& x) { return x.is_string() && !x.get<std::string>().empty(); }
bool isVec2(const json& x) { return x.is_array() && x.size() == 2 && isNum(x[0]) && isNum(x[1]); }
bool isVec3(const json& x) {
  return x.is_array() && x.size() == 3 && isNum(x[0]) && isNum(x[1]) && isNum(x[2]);
}
bool has(const json& o, const char* k) { return o.is_object() && o.contains(k); }
const json& at(const json& o, const char* k) {
  static const json kNull;
  return has(o, k) ? o.at(k) : kNull;
}
bool positive(const json& x) { return isNum(x) && x.get<double>() > 0; }
bool isOptName(const json& o, const char* k) {
  if (!has(o, k)) return true;
  const json& x = o.at(k);
  return isStr(x) && x.get<std::string>().find_first_of("|#&") == std::string::npos;
}
bool isShapeList(const json& x, std::size_t min) {
  if (!x.is_array() || x.size() < min) return false;
  for (const auto& s : x)
    if (!isStr(s)) return false;
  return true;
}

Err checkLoop(const json& loop, const std::string& pre) {
  if (!loop.is_object()) return pre + " must be a loop";
  if (!isOptName(loop, "tag")) return pre + ".tag must be a name without |, # or &";
  if (at(loop, "kind") == "circle")
    return isVec2(at(loop, "center")) && positive(at(loop, "radius"))
               ? Err{}
               : Err{pre + " circle needs a center and a positive radius"};
  const json& segs = at(loop, "segments");
  if (at(loop, "kind") != "segments" || !segs.is_array() || segs.empty())
    return pre + " must be a circle or a list of segments";
  for (const auto& seg : segs) {
    if (!seg.is_object() || !isVec2(at(seg, "from")) || !isVec2(at(seg, "to")))
      return pre + " has a bad segment";
    if (at(seg, "kind") == "arc" && !isVec2(at(seg, "mid"))) return pre + " arc needs a mid point";
    if (at(seg, "kind") != "line" && at(seg, "kind") != "arc")
      return pre + " segments must be lines or arcs";
    if (!isOptName(seg, "tag")) return pre + " segment tag must be a name without |, # or &";
  }
  return {};
}

Err checkProfile(const json& p, const std::string& op) {
  if (!p.is_object() || (at(p, "kind") != "polygon" && at(p, "kind") != "region"))
    return op + ".profile must be a polygon or a region";
  const json& plane = at(p, "plane");
  if (plane != "XY" && plane != "XZ" && plane != "YZ")
    return op + ".profile.plane must be XY, XZ or YZ";
  if (has(p, "offset") && !isNum(p["offset"])) return op + ".profile.offset must be a number";
  if (at(p, "kind") == "polygon") {
    const json& pts = at(p, "points");
    bool ok = pts.is_array() && pts.size() >= 3;
    if (ok)
      for (const auto& pt : pts) ok = ok && isVec2(pt);
    if (!ok) return op + ".profile.points must hold at least 3 [u, v] pairs";
    return {};
  }
  if (auto bad = checkLoop(at(p, "outer"), op + ".profile.outer")) return bad;
  if (!at(p, "holes").is_array()) return op + ".profile.holes must be a list";
  for (const auto& h : p["holes"])
    if (auto bad = checkLoop(h, op + ".profile.holes[]")) return bad;
  return {};
}

Err checkHole(const json& r) {
  if (!isStr(at(r, "shape"))) return "hole.shape must be a shape id";
  const json& plane = at(r, "plane");
  if (plane != "XY" && plane != "XZ" && plane != "YZ") return "hole.plane must be XY, XZ or YZ";
  if (!isNum(at(r, "start"))) return "hole.start must be a number";
  if (has(r, "flip") && !r["flip"].is_boolean()) return "hole.flip must be true or false";
  if (!isOptName(r, "name")) return "hole.name must be a name without |, # or &";
  const json& c = at(r, "centers");
  if (!c.is_array() || c.empty()) return "hole.centers must list at least one center";
  std::set<std::string> tags;
  for (const auto& x : c) {
    if (!x.is_object() || !isVec2(at(x, "at")) || !isStr(at(x, "tag")) || !isOptName(x, "tag"))
      return "hole.centers need a point and a tag without |, # or &";
    tags.insert(x["tag"].get<std::string>());
  }
  if (tags.size() != c.size()) return "hole.centers tags must be unique";
  const json& h = at(r, "hole");
  if (!h.is_object()) return "hole.hole must describe the hole";
  if (!positive(at(h, "diameter"))) return "hole.hole.diameter must be a positive number";
  if (!positive(at(h, "depth"))) return "hole.hole.depth must be a positive number";
  const double d = h["diameter"].get<double>();
  const double depth = h["depth"].get<double>();
  if (has(h, "counterbore") && has(h, "countersink"))
    return "hole.hole takes a counterbore or a countersink, not both";
  if (has(h, "counterbore")) {
    const json& cb = h["counterbore"];
    if (!cb.is_object() || !positive(at(cb, "diameter")) || !positive(at(cb, "depth")))
      return "hole.hole.counterbore needs a positive diameter and depth";
    if (cb["diameter"].get<double>() <= d)
      return "hole.hole.counterbore must be wider than the hole";
    if (cb["depth"].get<double>() >= depth)
      return "hole.hole.counterbore must be shallower than the hole";
  }
  if (has(h, "countersink")) {
    const json& cs = h["countersink"];
    const json& angle = at(cs, "angle");
    if (!cs.is_object() || !positive(at(cs, "diameter")) || !positive(angle) ||
        angle.get<double>() >= 180)
      return "hole.hole.countersink needs a positive diameter and an angle "
             "between 0 and 180";
    if (cs["diameter"].get<double>() <= d)
      return "hole.hole.countersink must be wider than the hole";
    if (countersinkDepth(d, cs["diameter"].get<double>(), angle.get<double>()) >= depth)
      return "hole.hole.countersink must be shallower than the hole";
  }
  return {};
}

}  // namespace

double countersinkDepth(double diameter, double top, double angle) {
  constexpr double kPi = 3.14159265358979323846;
  return (top - diameter) / 2 / std::tan(angle * kPi / 360);
}

std::optional<std::string> validateRequest(const json& r) {
  if (!r.is_object() || !has(r, "op") || !r["op"].is_string())
    return "request must be an object with an op";
  const auto op = r["op"].get<std::string>();
  if (op == "hello")
    return isNum(at(r, "clientVersion")) ? Err{} : Err{"hello.clientVersion must be a number"};
  if (op == "extrude") {
    if (auto bad = checkProfile(at(r, "profile"), op)) return bad;
    if (!positive(at(r, "depth"))) return "extrude.depth must be a positive number";
    const json& d = at(r, "direction");
    if (d != "one" && d != "symmetric" && d != "reverse")
      return "extrude.direction must be one, symmetric or reverse";
    if (!isOptName(r, "name")) return "extrude.name must be a name without |, # or &";
    return {};
  }
  if (op == "revolve") {
    if (auto bad = checkProfile(at(r, "profile"), op)) return bad;
    const json& a = at(r, "axis");
    if (!a.is_object() || !isVec2(at(a, "origin")) || !isVec2(at(a, "direction")))
      return "revolve.axis needs an origin and a direction";
    if (std::hypot(a["direction"][0].get<double>(), a["direction"][1].get<double>()) < 1e-9)
      return "revolve.axis.direction must not be zero";
    const json& angle = at(r, "angle");
    if (!positive(angle) || angle.get<double>() > 360)
      return "revolve.angle must be more than 0 and at most 360 degrees";
    if (!isOptName(r, "name")) return "revolve.name must be a name without |, # or &";
    return {};
  }
  if (op == "loft") {
    const json& ps = at(r, "profiles");
    if (!ps.is_array() || ps.size() < 2) return "loft.profiles must list at least 2 profiles";
    for (const auto& p : ps) {
      if (auto bad = checkProfile(p, op)) return bad;
      if (p.contains("holes") && p["holes"].is_array() && !p["holes"].empty())
        return "loft.profiles must be outlines without holes";
    }
    if (r.contains("ruled") && !r["ruled"].is_boolean()) return "loft.ruled must be true or false";
    if (!isOptName(r, "name")) return "loft.name must be a name without |, # or &";
    return {};
  }
  if (op == "sweep") {
    if (auto bad = checkProfile(at(r, "profile"), op)) return bad;
    const json& path = at(r, "path");
    if (!path.is_object()) return "sweep.path must be a path";
    const json& plane = at(path, "plane");
    if (plane != "XY" && plane != "XZ" && plane != "YZ") return "sweep.path.plane must be XY, XZ or YZ";
    if (has(path, "offset") && !isNum(path["offset"])) return "sweep.path.offset must be a number";
    const json& segs = at(path, "segments");
    if (!segs.is_array() || segs.empty()) return "sweep.path.segments must list at least one segment";
    if (auto bad = checkLoop({{"kind", "segments"}, {"segments", segs}}, "sweep.path")) return bad;
    for (std::size_t i = 1; i < segs.size(); ++i) {
      const json& a = segs[i - 1]["to"];
      const json& b = segs[i]["from"];
      if (std::hypot(a[0].get<double>() - b[0].get<double>(),
                     a[1].get<double>() - b[1].get<double>()) > 1e-6)
        return "sweep.path.segments must join head to tail";
    }
    if (!isOptName(r, "name")) return "sweep.name must be a name without |, # or &";
    return {};
  }
  if (op == "defeature") {
    if (!isStr(at(r, "shape"))) return "defeature.shape must be a shape id";
    const json& faces = at(r, "faces");
    bool ok = faces.is_array() && !faces.empty();
    if (ok)
      for (const auto& x : faces) ok = ok && isStr(x);
    if (!ok) return "defeature.faces must list at least one face name";
    return {};
  }
  if (op == "align") {
    if (!isStr(at(r, "shape"))) return "align.shape must be a shape id";
    if (!isStr(at(r, "face"))) return "align.face must be a face name";
    const json& to = at(r, "to");
    if (to != "parallel" && to != "perpendicular" && to != "concentric")
      return "align.to must be parallel, perpendicular or concentric";
    const json& ref = at(r, "reference");
    if (!ref.is_object()) return "align.reference must be an object";
    const bool round = to == "concentric";
    auto nonZero = [](const json& v) {
      return isVec3(v) && std::hypot(v[0].get<double>(), v[1].get<double>(), v[2].get<double>()) > 1e-9;
    };
    if (has(ref, "face")) {
      if (!isStr(ref["face"])) return "align.reference.face must be a face name";
      if (ref["face"] == r["face"]) return "align.reference.face must be another face";
    } else if (!round && has(ref, "normal")) {
      if (!nonZero(ref["normal"])) return "align.reference.normal must be a non-zero vector";
    } else if (round && has(ref, "axis")) {
      const json& a = ref["axis"];
      if (!a.is_object() || !isVec3(at(a, "origin")) || !nonZero(at(a, "direction")))
        return "align.reference.axis needs an origin and a non-zero direction";
    } else {
      return round ? "align.reference must be a face or an axis" : "align.reference must be a face or a normal";
    }
    return {};
  }
  if (op == "offset") {
    if (!isStr(at(r, "shape"))) return "offset.shape must be a shape id";
    const json& faces = at(r, "faces");
    bool ok = faces.is_array() && !faces.empty();
    if (ok)
      for (const auto& x : faces) ok = ok && isStr(x);
    if (!ok) return "offset.faces must list at least one face name";
    const json& d = at(r, "distance");
    if (!isNum(d) || d.get<double>() == 0) return "offset.distance must be a non-zero number";
    return {};
  }
  if (op == "draft") {
    if (!isStr(at(r, "shape"))) return "draft.shape must be a shape id";
    const json& faces = at(r, "faces");
    bool ok = faces.is_array() && !faces.empty();
    if (ok)
      for (const auto& x : faces) ok = ok && isStr(x);
    if (!ok) return "draft.faces must list at least one face name";
    const json& a = at(r, "angle");
    if (!isNum(a) || a.get<double>() == 0 || std::abs(a.get<double>()) >= 90)
      return "draft.angle must be a non-zero number of degrees under 90 either way";
    const json& plane = at(r, "plane");
    if (plane != "XY" && plane != "XZ" && plane != "YZ") return "draft.plane must be XY, XZ or YZ";
    if (has(r, "offset") && !isNum(r["offset"])) return "draft.offset must be a number";
    if (!isOptName(r, "name")) return "draft.name must be a name without |, # or &";
    return {};
  }
  if (op == "import") {
    if (at(r, "format") != "step") return "import.format must be step";
    if (!isStr(at(r, "data"))) return "import.data must be the file as text";
    const json& up = at(r, "up");
    if (!up.is_null() && up != "X" && up != "Y" && up != "Z") return "import.up must be X, Y or Z";
    if (!isOptName(r, "name")) return "import.name must be a name without |, # or &";
    return {};
  }
  if (op == "bulge") {
    if (!isStr(at(r, "shape"))) return "bulge.shape must be a shape id";
    if (!isStr(at(r, "face"))) return "bulge.face must be a face name";
    const json& h = at(r, "height");
    if (!h.is_number() || h.get<double>() == 0) return "bulge.height must be a non-zero number";
    if (!isOptName(r, "name")) return "bulge.name must be a name without |, # or &";
    return {};
  }
  if (op == "thread") {
    if (!isStr(at(r, "shape"))) return "thread.shape must be a shape id";
    if (!isStr(at(r, "face"))) return "thread.face must be a face name";
    if (!positive(at(r, "pitch"))) return "thread.pitch must be a positive number";
    if (has(r, "leadIn") && !r["leadIn"].is_boolean()) return "thread.leadIn must be true or false";
    if (!isOptName(r, "name")) return "thread.name must be a name without |, # or &";
    return {};
  }
  if (op == "fuse")
    return isShapeList(at(r, "shapes"), 2) ? Err{}
                                           : Err{"fuse.shapes must list at least 2 shape ids"};
  if (op == "cut") {
    if (!isStr(at(r, "shape"))) return "cut.shape must be a shape id";
    return isShapeList(at(r, "tools"), 1) ? Err{} : Err{"cut.tools must list at least 1 shape id"};
  }
  if (op == "fillet" || op == "chamfer") {
    if (!isStr(at(r, "shape"))) return op + ".shape must be a shape id";
    const char* size = op == "fillet" ? "radius" : "distance";
    if (!positive(at(r, size))) return op + "." + size + " must be a positive number";
    const json& e = at(r, "edges");
    if (!e.is_object()) return op + ".edges must be an edge selector";
    if (at(e, "kind") == "names") {
      if (!isShapeList(at(e, "names"), 1))
        return op + ".edges.names must list at least one edge name";
    } else if (at(e, "kind") != "all") {
      return op + ".edges.kind must be all or names";
    }
    if (!isOptName(r, "name")) return op + ".name must be a name without |, # or &";
    return {};
  }
  if (op == "shell") {
    if (!isStr(at(r, "shape"))) return "shell.shape must be a shape id";
    if (!positive(at(r, "thickness"))) return "shell.thickness must be a positive number";
    if (!isShapeList(at(r, "faces"), 1)) return "shell.faces must list at least one face name";
    if (!isOptName(r, "name")) return "shell.name must be a name without |, # or &";
    return {};
  }
  if (op == "hole") return checkHole(r);
  if (op == "move") {
    if (!isStr(at(r, "shape"))) return "move.shape must be a shape id";
    if (!isVec3(at(r, "position"))) return "move.position must be three numbers";
    const json& q = at(r, "rotation");
    bool good = q.is_array() && q.size() == 4;
    double n = 0;
    for (std::size_t i = 0; good && i < 4; ++i) {
      good = isNum(q[i]);
      if (good) n += q[i].get<double>() * q[i].get<double>();
    }
    if (!good || std::abs(std::sqrt(n) - 1) > 1e-6) return "move.rotation must be a unit quaternion x y z w";
    return {};
  }
  if (op == "reflect") {
    if (!isStr(at(r, "shape"))) return "reflect.shape must be a shape id";
    const json& p = at(r, "plane");
    if (!(p == "XY" || p == "XZ" || p == "YZ")) return "reflect.plane must be XY, XZ or YZ";
    return {};
  }
  if (op == "compose") {
    const json& parts = at(r, "parts");
    if (!parts.is_array() || parts.empty()) return "compose.parts must list at least one part";
    for (const auto& p : parts) {
      if (!p.is_object() || !isStr(at(p, "shape"))) return "compose.parts need a shape id each";
      if (!isVec3(at(p, "position"))) return "compose.parts[].position must be three numbers";
      const json& q = at(p, "rotation");
      bool good = q.is_array() && q.size() == 4;
      double n = 0;
      for (std::size_t i = 0; good && i < 4; ++i) {
        good = isNum(q[i]);
        if (good) n += q[i].get<double>() * q[i].get<double>();
      }
      if (!good || std::abs(std::sqrt(n) - 1) > 1e-6)
        return "compose.parts[].rotation must be a unit quaternion x y z w";
      if (!isOptName(p, "prefix")) return "compose.parts[].prefix must be a name without |, # or &";
    }
    return {};
  }
  if (op == "project") {
    if (!isStr(at(r, "shape"))) return "project.shape must be a shape id";
    const json& t = at(r, "toward");
    const json& x = at(r, "right");
    if (!isVec3(t) || !isVec3(x)) return "project.toward and project.right must be three numbers each";
    double lt = 0, lx = 0, d = 0;
    for (int i = 0; i < 3; ++i) {
      const double a = t[i], b = x[i];
      lt += a * a;
      lx += b * b;
      d += a * b;
    }
    lt = std::sqrt(lt);
    lx = std::sqrt(lx);
    if (lt < 1e-9 || lx < 1e-9) return "project.toward and project.right must not be zero";
    if (std::abs(d) > 1e-6 * lt * lx) return "project.right must be square to project.toward";
    if (has(r, "tolerance") && !positive(r["tolerance"]))
      return "project.tolerance must be a positive number";
    return {};
  }
  if (op == "tessellate") {
    if (!isStr(at(r, "shape"))) return "tessellate.shape must be a shape id";
    if (has(r, "tolerance") && !positive(r["tolerance"]))
      return "tessellate.tolerance must be a positive number";
    return {};
  }
  if (op == "measure")
    return isStr(at(r, "shape")) ? Err{} : Err{"measure.shape must be a shape id"};
  if (op == "distance") {
    if (!isStr(at(r, "shape"))) return "distance.shape must be a shape id";
    for (const char* k : {"a", "b"}) {
      const json& t = at(r, k);
      const std::string key = k;
      if (!t.is_object()) return "distance." + key + " must have one of face, edge or point";
      int n = 0;
      std::string which;
      for (const char* f : {"face", "edge", "point"})
        if (t.contains(f)) {
          ++n;
          which = f;
        }
      if (n != 1) return "distance." + key + " must have one of face, edge or point";
      if (which == "point" ? !isVec3(t["point"]) : !isStr(t[which]))
        return "distance." + key + "." + which + " must be " +
               (which == "point" ? "three numbers" : "a name");
    }
    return {};
  }
  if (op == "thickness") {
    if (!isStr(at(r, "shape"))) return "thickness.shape must be a shape id";
    if (!isStr(at(r, "face"))) return "thickness.face must be a face name";
    return isVec3(at(r, "at")) ? Err{} : Err{"thickness.at must be three numbers"};
  }
  if (op == "export") {
    if (!isStr(at(r, "shape"))) return "export.shape must be a shape id";
    const json& f = at(r, "format");
    return f == "step" || f == "stl" ? Err{} : Err{"export.format must be step or stl"};
  }
  if (op == "release")
    return isShapeList(at(r, "shapes"), 0) ? Err{}
                                           : Err{"release.shapes must be a list of shape ids"};
  return "unknown op \"" + op + "\"";
}

}  // namespace sparrow
