#include "kernel.hpp"

#include <array>
#include <cmath>
#include <functional>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <memory>
#include <optional>
#include <sstream>
#include <vector>
#include <set>
#include <algorithm>

#include <BRepAdaptor_Curve.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepAlgoAPI_Cut.hxx>
#include <BRepBuilderAPI_Copy.hxx>
#include <BRepAlgoAPI_Defeaturing.hxx>
#include <ShapeUpgrade_UnifySameDomain.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepOffsetAPI_MakeFilling.hxx>
#include <TopExp_Explorer.hxx>
#include <BRepAlgoAPI_Fuse.hxx>
#include <BRepBndLib.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRepExtrema_DistShapeShape.hxx>
#include <BRepBuilderAPI_MakeWire.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <BRepFilletAPI_MakeChamfer.hxx>
#include <BRepFilletAPI_MakeFillet.hxx>
#include <BRepGProp.hxx>
#include <BRepGProp_Face.hxx>
#include <GeomAPI_ProjectPointOnSurf.hxx>
#include <IntCurvesFace_ShapeIntersector.hxx>
#include <BRepLProp_SLProps.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRepAlgoAPI_Common.hxx>
#include <BRepBuilderAPI_MakePolygon.hxx>
#include <BRepBuilderAPI_MakeSolid.hxx>
#include <BRepBuilderAPI_Sewing.hxx>
#include <BRepFill.hxx>
#include <BRepLib.hxx>
#include <BRepOffsetAPI_DraftAngle.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <BRepTools.hxx>
#include <Geom2d_Line.hxx>
#include <Geom_BSplineSurface.hxx>
#include <Geom_CylindricalSurface.hxx>
#include <ShapeFix_Shell.hxx>
#include <BRepOffsetAPI_MakePipeShell.hxx>
#include <BRepOffsetAPI_MakeThickSolid.hxx>
#include <BRepOffsetAPI_MakeOffsetShape.hxx>
#include <BRepOffsetAPI_ThruSections.hxx>
#include <BRepPrimAPI_MakePrism.hxx>
#include <BRepPrimAPI_MakeRevol.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <GCPnts_QuasiUniformDeflection.hxx>
#include <HLRAlgo_Projector.hxx>
#include <HLRBRep_Algo.hxx>
#include <HLRBRep_HLRToShape.hxx>
#include <TopoDS_Compound.hxx>
#include <BRep_Builder.hxx>
#include <gp_Quaternion.hxx>
#include <GC_MakeArcOfCircle.hxx>
#include <GProp_GProps.hxx>
#include <Interface_Static.hxx>
#include <Poly_Triangulation.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <STEPControl_Reader.hxx>
#include <STEPControl_Writer.hxx>
#include <Standard_Failure.hxx>
#include <Standard_Version.hxx>
#include <StlAPI_Writer.hxx>
#include <TopExp.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <TopTools_ListOfShape.hxx>
#include <TopoDS.hxx>
#include <gp_Circ.hxx>

#include "base64.hpp"
#include "validate.hpp"

namespace sparrow {
namespace {

using nlohmann::json;

Frame frameOf(const std::string& plane) {
  const gp_Pnt o(0, 0, 0);
  if (plane == "XZ") return {o, gp_Vec(1, 0, 0), gp_Vec(0, 0, 1), gp_Vec(0, -1, 0)};
  if (plane == "YZ") return {o, gp_Vec(0, 1, 0), gp_Vec(0, 0, 1), gp_Vec(1, 0, 0)};
  return {o, gp_Vec(1, 0, 0), gp_Vec(0, 1, 0), gp_Vec(0, 0, 1)};
}

/// A profile's plane, moved `offset` along its normal.
Frame profileFrame(const json& profile) {
  Frame f = frameOf(profile["plane"]);
  f.o = f.o.Translated(f.n * profile.value("offset", 0.0));
  return f;
}

/// A profile's outlines, outer first. A polygon becomes lines tagged e0, e1,
/// ...
std::vector<json> loopsOf(const json& profile) {
  std::vector<json> loops;
  if (profile["kind"] == "polygon") {
    json segs = json::array();
    const auto& pts = profile["points"];
    for (std::size_t i = 0; i < pts.size(); ++i)
      segs.push_back({{"kind", "line"},
                      {"from", pts[i]},
                      {"to", pts[(i + 1) % pts.size()]},
                      {"tag", "e" + std::to_string(i)}});
    loops.push_back({{"kind", "segments"}, {"segments", segs}});
  } else {
    loops.push_back(profile["outer"]);
    for (const auto& h : profile["holes"]) loops.push_back(h);
  }
  return loops;
}

gp_Pnt centreOf(const TopoDS_Shape& s, bool face) {
  GProp_GProps props;
  if (face)
    BRepGProp::SurfaceProperties(s, props);
  else
    BRepGProp::LinearProperties(s, props);
  return props.CentreOfMass();
}

/// An edge of an outline and the tag of the sketch curve it came from.
struct TaggedEdge {
  TopoDS_Edge edge;
  std::string tag;
  std::size_t loop;
};

/// Builds one closed outline in a frame, adding its edges to `tagged`.
TopoDS_Wire buildWire(const json& loop, const Frame& f, std::size_t li,
                      std::vector<TaggedEdge>* tagged) {
  auto at = [&](const json& p) {
    return f.o.Translated(f.u * p[0].get<double>() + f.v * p[1].get<double>());
  };
  BRepBuilderAPI_MakeWire mw;
  if (loop["kind"] == "circle") {
    gp_Circ c(gp_Ax2(at(loop["center"]), gp_Dir(f.n)), loop["radius"].get<double>());
    TopoDS_Edge e = BRepBuilderAPI_MakeEdge(c);
    if (tagged) tagged->push_back({e, loop.value("tag", "loop" + std::to_string(li)), li});
    mw.Add(e);
  } else {
    const auto& segs = loop["segments"];
    for (std::size_t i = 0; i < segs.size(); ++i) {
      const json& s = segs[i];
      TopoDS_Edge e;
      if (s["kind"] == "line") {
        e = BRepBuilderAPI_MakeEdge(at(s["from"]), at(s["to"]));
      } else {
        GC_MakeArcOfCircle arc(at(s["from"]), at(s["mid"]), at(s["to"]));
        if (!arc.IsDone()) throw ServiceError("CONSTRUCTION_FAILED", "arc points are in a line");
        e = BRepBuilderAPI_MakeEdge(arc.Value());
      }
      if (tagged)
        tagged->push_back(
            {e, s.value("tag", "loop" + std::to_string(li) + "." + std::to_string(i)), li});
      mw.Add(e);
    }
  }
  if (!mw.IsDone()) throw ServiceError("CONSTRUCTION_FAILED", "outline does not close");
  return mw.Wire();
}

/// The tag of the tagged edge nearest each of a shape's edges, by centre.
std::vector<std::string> edgeTags(const TopTools_IndexedMapOfShape& edges,
                                  const std::vector<TaggedEdge>& tagged) {
  std::vector<gp_Pnt> centres;
  for (const auto& t : tagged) centres.push_back(centreOf(t.edge, false));
  std::vector<std::string> out;
  for (int i = 1; i <= edges.Extent(); ++i) {
    const gp_Pnt c = centreOf(edges(i), false);
    std::size_t best = 0;
    double bestD = 1e300;
    for (std::size_t j = 0; j < centres.size(); ++j) {
      const double d = c.SquareDistance(centres[j]);
      if (d < bestD) best = j, bestD = d;
    }
    out.push_back(tagged.empty() ? "edge" : tagged[best].tag);
  }
  return out;
}

/// Normal of a flat face, following its orientation.
gp_Dir normalOf(const TopoDS_Face& face) {
  BRepAdaptor_Surface s(face);
  gp_Dir n = s.Plane().Axis().Direction();
  if (face.Orientation() == TopAbs_REVERSED) n.Reverse();
  return n;
}

/// The solid a right-handed thread groove fills: a trapezoid in the meridian
/// plane, `coverHalf` wide at `cover` and `rootHalf` at `root`, wound `len`
/// along the axis from `v0`. Built from helices drawn on the two cylinders,
/// ruled flanks between them and flat ends, in half-turn patches so no face
/// runs past a cylinder's period. Booleans on a swept helix fail at random in
/// Open CASCADE 7.6; on these exact surfaces they hold.
TopoDS_Solid threadGroove(const gp_Ax3& ax, double pitch, double cover, double root,
                          double coverHalf, double rootHalf, double v0, double len) {
  Handle(Geom_CylindricalSurface) cs = new Geom_CylindricalSurface(ax, cover);
  Handle(Geom_CylindricalSurface) rs = new Geom_CylindricalSurface(ax, root);
  const double k = pitch / (2 * M_PI);
  auto onCylinder = [](const Handle(Geom_CylindricalSurface)& s, gp_Pnt2d from, gp_Dir2d dir,
                       double length) {
    TopoDS_Edge e = BRepBuilderAPI_MakeEdge(new Geom2d_Line(from, dir), s, 0, length);
    BRepLib::BuildCurves3d(e, 1e-7);
    return e;
  };
  const double uEnd = 2 * M_PI * len / pitch;
  const int patches = static_cast<int>(std::ceil(uEnd / M_PI - 1e-9));
  BRepBuilderAPI_Sewing sew(1e-6);
  for (int i = 0; i < patches; ++i) {
    const double a = M_PI * i, b = std::min(M_PI * (i + 1), uEnd);
    // Each patch starts at angle 0 or half a turn, so it stays inside one period.
    const double ua = (i % 2) * M_PI, ub = ua + (b - a);
    auto helix = [&](const Handle(Geom_CylindricalSurface)& s, double dv) {
      return onCylinder(s, gp_Pnt2d(ua, v0 + k * a + dv), gp_Dir2d(1, k),
                        (b - a) * std::sqrt(1 + k * k));
    };
    const TopoDS_Edge lowCover = helix(cs, -coverHalf), lowRoot = helix(rs, -rootHalf),
                      upRoot = helix(rs, rootHalf), upCover = helix(cs, coverHalf);
    sew.Add(BRepFill::Face(lowCover, lowRoot));
    sew.Add(BRepFill::Face(upRoot, upCover));
    for (const auto& [s, lo, hi, half] :
         {std::tuple{rs, lowRoot, upRoot, rootHalf}, std::tuple{cs, lowCover, upCover, coverHalf}}) {
      BRepBuilderAPI_MakeWire w;
      w.Add(lo);
      w.Add(onCylinder(s, gp_Pnt2d(ub, v0 + k * b - half), gp_Dir2d(0, 1), 2 * half));
      w.Add(TopoDS::Edge(hi.Reversed()));
      w.Add(TopoDS::Edge(
          onCylinder(s, gp_Pnt2d(ua, v0 + k * a - half), gp_Dir2d(0, 1), 2 * half).Reversed()));
      sew.Add(BRepBuilderAPI_MakeFace(s, w.Wire()).Face());
    }
  }
  for (const double u : {0.0, uEnd}) {
    const gp_Vec radial =
        gp_Vec(ax.XDirection()) * std::cos(u) + gp_Vec(ax.YDirection()) * std::sin(u);
    auto at = [&](double r, double dv) {
      return ax.Location().Translated(radial * r + gp_Vec(ax.Direction()) * (v0 + k * u + dv));
    };
    sew.Add(BRepBuilderAPI_MakeFace(BRepBuilderAPI_MakePolygon(at(cover, -coverHalf),
                                                              at(root, -rootHalf),
                                                              at(root, rootHalf),
                                                              at(cover, coverHalf), true)
                                        .Wire())
                .Face());
  }
  sew.Perform();
  const TopoDS_Shape sewn = sew.SewedShape();
  if (sewn.ShapeType() != TopAbs_SHELL) throw ServiceError("CONSTRUCTION_FAILED", "thread failed");
  ShapeFix_Shell fix(TopoDS::Shell(sewn));
  fix.Perform();
  TopoDS_Solid solid = BRepBuilderAPI_MakeSolid(fix.Shell()).Solid();
  BRepLib::OrientClosedSolid(solid);
  return solid;
}

std::string replaceAll(std::string s, char from, char to) {
  for (auto& c : s)
    if (c == from) c = to;
  return s;
}

std::vector<std::uint8_t> readFile(const std::filesystem::path& p) {
  std::ifstream in(p, std::ios::binary);
  return {std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>()};
}

/// A temporary file that is removed when it goes out of scope.
struct TempFile {
  std::filesystem::path path;
  explicit TempFile(const char* ext) {
    static int counter = 0;
    path = std::filesystem::temp_directory_path() /
           ("sparrow-" + std::to_string(reinterpret_cast<std::uintptr_t>(this)) + "-" +
            std::to_string(++counter) + ext);
  }
  ~TempFile() {
    std::error_code ec;
    std::filesystem::remove(path, ec);
  }
};

}  // namespace

std::string Kernel::version() { return OCC_VERSION_COMPLETE; }

const Kernel::Kept& Kernel::get(const json& id) const {
  const auto it = shapes_.find(id.get<std::string>());
  if (it == shapes_.end()) throw ServiceError("NOT_FOUND", "no shape " + id.get<std::string>());
  return it->second;
}

std::string Kernel::keep(TopoDS_Shape shape, Names faces) {
  const std::string id = "s" + std::to_string(next_++);
  shapes_.emplace(id, Kept{std::move(shape), std::move(faces)});
  return id;
}

json Kernel::extrude(const json& req) {
  const Frame f = profileFrame(req["profile"]);
  const double depth = req["depth"];
  const std::string direction = req["direction"];
  const double dist = direction == "reverse" ? -depth : depth;
  const double shift = direction == "symmetric" ? -depth / 2 : 0;
  Frame at = f;
  at.o = f.o.Translated(f.n * shift);
  Kept out = sweep(loopsOf(req["profile"]), at, req.value("name", "extrude"),
                   [&](const TopoDS_Face& face) {
                     return std::make_unique<BRepPrimAPI_MakePrism>(face, f.n * dist);
                   });
  return {{"shape", keep(out.shape, std::move(out.faces))}};
}

json Kernel::revolve(const json& req) {
  const Frame f = profileFrame(req["profile"]);
  const auto& o = req["axis"]["origin"];
  const auto& d = req["axis"]["direction"];
  const gp_Pnt point = f.o.Translated(f.u * o[0].get<double>() + f.v * o[1].get<double>());
  const gp_Dir dir(f.u * d[0].get<double>() + f.v * d[1].get<double>());
  const double angle = req["angle"].get<double>() * M_PI / 180;
  Kept out =
      sweep(loopsOf(req["profile"]), f, req.value("name", "revolve"), [&](const TopoDS_Face& face) {
        return std::make_unique<BRepPrimAPI_MakeRevol>(face, gp_Ax1(point, dir), angle);
      });
  return {{"shape", keep(out.shape, std::move(out.faces))}};
}

/// A solid through each profile's outline in turn. Sides are named after the
/// first outline's curves, caps after its first tag.
json Kernel::loft(const json& req) {
  const std::string name = req.value("name", "loft");
  BRepOffsetAPI_ThruSections op(Standard_True, req.value("ruled", false));
  std::vector<TaggedEdge> tagged;
  TopoDS_Wire first;
  const auto& profiles = req["profiles"];
  for (std::size_t i = 0; i < profiles.size(); ++i) {
    const TopoDS_Wire w =
        buildWire(loopsOf(profiles[i])[0], profileFrame(profiles[i]), 0, i == 0 ? &tagged : nullptr);
    if (i == 0) first = w;
    op.AddWire(w);
  }
  op.CheckCompatibility(Standard_True);
  op.Build();
  if (!op.IsDone()) throw ServiceError("CONSTRUCTION_FAILED", "loft failed");
  const TopoDS_Shape solid = op.Shape();
  const auto firstEdges = subShapes(first, TopAbs_EDGE);
  const std::vector<std::string> edgeTag = edgeTags(firstEdges, tagged);
  std::string cap = "profile";
  for (const auto& t : tagged)
    if (cap == "profile" || t.tag < cap) cap = t.tag;
  Names names = carryNames(
      op, solid, {},
      [&](const TopTools_IndexedMapOfShape& faces, std::vector<std::optional<std::string>>& out) {
        for (int i = 1; i <= firstEdges.Extent(); ++i) {
          const TopoDS_Shape g = op.GeneratedFace(firstEdges(i));
          if (g.IsNull()) continue;
          const int pos = faces.FindIndex(g);
          if (pos > 0 && !out[pos - 1]) out[pos - 1] = name + "/side:" + edgeTag[i - 1];
        }
        for (const auto& [cap_shape, label] :
             {std::pair{op.FirstShape(), "/start:"}, std::pair{op.LastShape(), "/end:"}}) {
          const auto capFaces = subShapes(cap_shape, TopAbs_FACE);
          for (int c = 1; c <= capFaces.Extent(); ++c) {
            const int pos = faces.FindIndex(capFaces(c));
            if (pos > 0 && !out[pos - 1]) out[pos - 1] = name + label + cap;
          }
        }
      },
      name + "/face");
  return {{"shape", keep(solid, std::move(names))}};
}

/// Moves a profile along a path. Each outline is swept on its own, with square
/// corners where the path turns, and the holes are cut from the outer one.
/// Sides are named after both the profile and the path curves.
json Kernel::sweepAlong(const json& req) {
  const std::string name = req.value("name", "sweep");
  const json& path = req["path"];
  std::vector<TaggedEdge> pathTagged;
  const TopoDS_Wire spine =
      buildWire({{"kind", "segments"}, {"segments", path["segments"]}}, profileFrame(path), 0,
                &pathTagged);
  for (std::size_t i = 0; i < pathTagged.size(); ++i)
    if (!path["segments"][i].contains("tag")) pathTagged[i].tag = "path" + std::to_string(i);
  const auto spineEdges = subShapes(spine, TopAbs_EDGE);
  const std::vector<std::string> spineTag = edgeTags(spineEdges, pathTagged);
  // The path segment a side face runs along: the one nearest its centre.
  auto segmentOf = [&](const TopoDS_Shape& face) {
    const TopoDS_Vertex c = BRepBuilderAPI_MakeVertex(centreOf(face, true)).Vertex();
    int best = 1;
    double bestD = 1e300;
    for (int i = 1; i <= spineEdges.Extent(); ++i) {
      BRepExtrema_DistShapeShape d(c, spineEdges(i));
      if (d.IsDone() && d.Value() < bestD) best = i, bestD = d.Value();
    }
    return spineTag[best - 1];
  };

  const Frame f = profileFrame(req["profile"]);
  const std::vector<json> loops = loopsOf(req["profile"]);
  std::string cap = "profile";
  std::vector<Kept> solids;
  for (std::size_t li = 0; li < loops.size(); ++li) {
    std::vector<TaggedEdge> tagged;
    const TopoDS_Wire wire = buildWire(loops[li], f, li, &tagged);
    if (li == 0)
      for (const auto& t : tagged)
        if (cap == "profile" || t.tag < cap) cap = t.tag;
    const auto wireEdges = subShapes(wire, TopAbs_EDGE);
    const std::vector<std::string> edgeTag = edgeTags(wireEdges, tagged);
    BRepOffsetAPI_MakePipeShell op(spine);
    op.SetTransitionMode(BRepBuilderAPI_RightCorner);
    op.Add(wire);
    op.Build();
    if (!op.IsDone() || !op.MakeSolid()) throw ServiceError("CONSTRUCTION_FAILED", "sweep failed");
    const TopoDS_Shape solid = op.Shape();
    const TopoDS_Shape first = op.FirstShape();
    const TopoDS_Shape last = op.LastShape();
    Names names = carryNames(
        op, solid, {},
        [&](const TopTools_IndexedMapOfShape& faces, std::vector<std::optional<std::string>>& out) {
          for (int i = 1; i <= wireEdges.Extent(); ++i)
            for (const auto& g : op.Generated(wireEdges(i))) {
              const int pos = faces.FindIndex(g);
              if (pos > 0 && !out[pos - 1])
                out[pos - 1] = name + "/side:" + edgeTag[i - 1] + "." + segmentOf(g);
            }
          for (const auto& [cap_shape, label] :
               {std::pair{first, "/start:"}, std::pair{last, "/end:"}}) {
            const auto capFaces = subShapes(cap_shape, TopAbs_FACE);
            for (int c = 1; c <= capFaces.Extent(); ++c) {
              const int pos = faces.FindIndex(capFaces(c));
              if (pos > 0 && !out[pos - 1]) out[pos - 1] = name + label + cap;
            }
          }
        },
        name + "/face");
    solids.push_back({solid, std::move(names)});
  }
  if (solids.size() == 1) return {{"shape", keep(solids[0].shape, std::move(solids[0].faces))}};
  Kept out = cutAll(solids[0], std::vector<Kept>(solids.begin() + 1, solids.end()));
  return {{"shape", keep(out.shape, std::move(out.faces))}};
}

/// Turns each hole's outline round its axis and cuts it from the shape. The
/// outline lies in the plane through the axis and the sketch's u direction.
json Kernel::hole(const json& req) {
  const Kept& body = get(req["shape"]);
  const std::string name = req.value("name", "hole");
  const Frame plane = frameOf(req["plane"]);
  const gp_Vec down = plane.n * (req.value("flip", false) ? 1.0 : -1.0);
  const double start = req["start"];
  const json& h = req["hole"];

  // The half cross-section, as holeOutline in packages/protocol/src/holes.ts.
  const double r = h["diameter"].get<double>() / 2;
  const double depth = h["depth"];
  const double top = -kHoleLead;
  std::vector<std::pair<std::array<double, 2>, std::string>> pts;
  if (h.contains("counterbore")) {
    const double rc = h["counterbore"]["diameter"].get<double>() / 2;
    const double dc = h["counterbore"]["depth"];
    pts = {{{0, top}, "lead"}, {{rc, top}, "cbore"}, {{rc, dc}, "seat"}, {{r, dc}, "bore"}};
  } else if (h.contains("countersink")) {
    const double rs = h["countersink"]["diameter"].get<double>() / 2;
    const double ds =
        countersinkDepth(h["diameter"], h["countersink"]["diameter"], h["countersink"]["angle"]);
    pts = {{{0, top}, "lead"}, {{rs, top}, "lead"}, {{rs, 0}, "csink"}, {{r, ds}, "bore"}};
  } else {
    pts = {{{0, top}, "lead"}, {{r, top}, "bore"}};
  }
  pts.push_back({{r, depth}, "bottom"});
  pts.push_back({{0, depth}, "axis"});

  std::vector<Kept> tools;
  for (const auto& c : req["centers"]) {
    const std::string tag = c["tag"];
    json segs = json::array();
    for (std::size_t i = 0; i < pts.size(); ++i) {
      const auto& [from, part] = pts[i];
      const auto& to = pts[(i + 1) % pts.size()].first;
      segs.push_back({{"kind", "line"},
                      {"from", {from[0], from[1]}},
                      {"to", {to[0], to[1]}},
                      {"tag", part + "." + tag}});
    }
    const gp_Pnt o = plane.o.Translated(plane.u * c["at"][0].get<double>() +
                                        plane.v * c["at"][1].get<double>() + plane.n * start);
    const Frame f{o, plane.u, down, plane.u.Crossed(down)};
    tools.push_back(
        sweep({{{"kind", "segments"}, {"segments", segs}}}, f, name, [&](const TopoDS_Face& face) {
          return std::make_unique<BRepPrimAPI_MakeRevol>(face, gp_Ax1(o, gp_Dir(down)), 2 * M_PI);
        }));
  }
  Kept out = cutAll(body, tools);
  return {{"shape", keep(out.shape, std::move(out.faces))}};
}

Kernel::Kept Kernel::sweep(
    const std::vector<json>& loops, const Frame& f, const std::string& name,
    const std::function<std::unique_ptr<BRepPrimAPI_MakeSweep>(const TopoDS_Face&)>& make) {
  std::vector<TaggedEdge> tagged;
  std::vector<TopoDS_Wire> wires;
  for (std::size_t li = 0; li < loops.size(); ++li) wires.push_back(buildWire(loops[li], f, li, &tagged));

  BRepBuilderAPI_MakeFace mf(wires[0], Standard_True);
  if (!mf.IsDone()) throw ServiceError("CONSTRUCTION_FAILED", "outline is not flat");
  const gp_Dir outerNormal = normalOf(mf.Face());
  for (std::size_t i = 1; i < wires.size(); ++i) {
    // A hole runs the other way round from its face.
    TopoDS_Wire hole = wires[i];
    if (normalOf(BRepBuilderAPI_MakeFace(hole, Standard_True).Face()).Dot(outerNormal) > 0)
      hole.Reverse();
    mf.Add(hole);
  }
  const TopoDS_Face face = mf.Face();

  // Match the face's edges to our tagged edges by their centres.
  const auto faceEdges = subShapes(face, TopAbs_EDGE);
  const std::vector<std::string> edgeTag = edgeTags(faceEdges, tagged);
  std::string cap = "profile";
  for (const auto& t : tagged)
    if (t.loop == 0 && (cap == "profile" || t.tag < cap)) cap = t.tag;

  const auto mk = make(face);
  mk->Build();
  if (!mk->IsDone()) throw ServiceError("CONSTRUCTION_FAILED", "sweep failed");
  auto& op = *mk;
  const TopoDS_Shape solid = op.Shape();
  const TopoDS_Shape first = op.FirstShape();
  const TopoDS_Shape last = op.LastShape();
  Names names = carryNames(
      op, solid, {},
      [&](const TopTools_IndexedMapOfShape& faces, std::vector<std::optional<std::string>>& out) {
        for (int i = 1; i <= faceEdges.Extent(); ++i)
          for (const auto& g : op.Generated(faceEdges(i))) {
            const int pos = faces.FindIndex(g);
            if (pos > 0 && !out[pos - 1]) out[pos - 1] = name + "/side:" + edgeTag[i - 1];
          }
        for (const auto& [cap_shape, label] :
             {std::pair{first, "/start:"}, std::pair{last, "/end:"}}) {
          const auto capFaces = subShapes(cap_shape, TopAbs_FACE);
          for (int c = 1; c <= capFaces.Extent(); ++c) {
            const int pos = faces.FindIndex(capFaces(c));
            if (pos > 0 && !out[pos - 1]) out[pos - 1] = name + label + cap;
          }
        }
        // OCCT 7.6 loses the history of faces a full revolve makes from
        // curves square to the axis. Such a face still holds the middle of
        // the curve that made it, so name it from that.
        for (int p = 1; p <= faces.Extent(); ++p) {
          if (out[p - 1]) continue;
          for (int i = 1; i <= faceEdges.Extent(); ++i) {
            BRepAdaptor_Curve c(TopoDS::Edge(faceEdges(i)));
            const gp_Pnt mid = c.Value((c.FirstParameter() + c.LastParameter()) / 2);
            BRepExtrema_DistShapeShape d(BRepBuilderAPI_MakeVertex(mid).Vertex(), faces(p));
            if (d.IsDone() && d.Value() < 1e-6) {
              out[p - 1] = name + "/side:" + edgeTag[i - 1];
              break;
            }
          }
        }
      },
      name + "/face");
  return {solid, std::move(names)};
}

json Kernel::fuse(const json& req) {
  const auto& ids = req["shapes"];
  TopoDS_Shape acc = get(ids[0]).shape;
  Names accNames = get(ids[0]).faces;
  for (std::size_t i = 1; i < ids.size(); ++i) {
    const Kept& next = get(ids[i]);
    BRepAlgoAPI_Fuse op(acc, next.shape);
    if (!op.IsDone() || op.HasErrors()) throw ServiceError("CONSTRUCTION_FAILED", "fuse failed");
    op.SimplifyResult(Standard_True, Standard_True, 1e-6);
    const TopoDS_Shape result = op.Shape();
    Names names = carryNames(
        op, result, {{acc, accNames}, {next.shape, next.faces}}, [](const auto&, auto&) {},
        "fuse/new");
    acc = result;
    accNames = std::move(names);
  }
  return {{"shape", keep(acc, std::move(accNames))}};
}

json Kernel::cut(const json& req) {
  std::vector<Kept> tools;
  for (const auto& id : req["tools"]) tools.push_back(get(id));
  Kept out = cutAll(get(req["shape"]), tools);
  return {{"shape", keep(out.shape, std::move(out.faces))}};
}

/// Cuts tools from a body one by one.
Kernel::Kept Kernel::cutAll(const Kept& body, const std::vector<Kept>& tools, bool simplify) {
  TopoDS_Shape acc = body.shape;
  Names accNames = body.faces;
  for (const Kept& tool : tools) {
    BRepAlgoAPI_Cut op(acc, tool.shape);
    if (!op.IsDone() || op.HasErrors()) throw ServiceError("CONSTRUCTION_FAILED", "cut failed");
    if (simplify) op.SimplifyResult(Standard_True, Standard_True, 1e-6);
    const TopoDS_Shape result = op.Shape();
    Names names = carryNames(
        op, result, {{acc, accNames}, {tool.shape, tool.faces}}, [](const auto&, auto&) {},
        "cut/new");
    acc = result;
    accNames = std::move(names);
  }
  return {acc, std::move(accNames)};
}

json Kernel::fillet(const json& req) { return edgeOp(req); }
json Kernel::chamfer(const json& req) { return edgeOp(req); }

/// Fillet or chamfer: both replace edges with new faces named after them.
json Kernel::edgeOp(const json& req) {
  const std::string op = req["op"];
  const bool round = op == "fillet";
  const Kept& src = get(req["shape"]);
  if (subShapes(src.shape, TopAbs_SOLID).Extent() == 0)
    throw ServiceError("BAD_REQUEST", op + " needs a solid");
  const std::string name = req.value("name", op);
  const Names all = edgeNames(src.shape, src.faces);
  const auto edges = subShapes(src.shape, TopAbs_EDGE);
  std::vector<int> picked;
  if (req["edges"]["kind"] == "names") {
    const auto r = resolveEdges(all, req["edges"]["names"].get<std::vector<std::string>>());
    if (!r.missing.empty()) {
      std::string list = r.missing[0];
      for (std::size_t i = 1; i < r.missing.size(); ++i) list += ", " + r.missing[i];
      throw ServiceError("NOT_FOUND", "missing edges: " + list);
    }
    picked = r.positions;
  } else {
    for (int i = 0; i < edges.Extent(); ++i) picked.push_back(i);
  }
  std::unique_ptr<BRepFilletAPI_LocalOperation> mk;
  if (round) {
    auto f = std::make_unique<BRepFilletAPI_MakeFillet>(src.shape);
    for (int i : picked) f->Add(req["radius"].get<double>(), TopoDS::Edge(edges(i + 1)));
    mk = std::move(f);
  } else {
    auto c = std::make_unique<BRepFilletAPI_MakeChamfer>(src.shape);
    for (int i : picked) c->Add(req["distance"].get<double>(), TopoDS::Edge(edges(i + 1)));
    mk = std::move(c);
  }
  mk->Build();
  if (!mk->IsDone()) throw ServiceError("CONSTRUCTION_FAILED", op + " failed");
  const TopoDS_Shape result = mk->Shape();
  // A size the edges can't take can also come back as an invalid solid.
  if (!BRepCheck_Analyzer(result).IsValid()) throw ServiceError("CONSTRUCTION_FAILED", op + " failed");
  const std::string made = round ? "/round:" : "/bevel:";
  Names names = carryNames(
      *mk, result, {{src.shape, src.faces}},
      [&](const TopTools_IndexedMapOfShape& faces, std::vector<std::optional<std::string>>& out) {
        for (int i = 1; i <= edges.Extent(); ++i)
          for (const auto& g : mk->Generated(edges(i))) {
            const int pos = faces.FindIndex(g);
            if (pos > 0 && !out[pos - 1])
              out[pos - 1] = name + made + replaceAll(all[i - 1], '|', '&');
          }
      },
      name + "/corner");
  return {{"shape", keep(result, std::move(names))}};
}

json Kernel::shell(const json& req) {
  const Kept& src = get(req["shape"]);
  if (subShapes(src.shape, TopAbs_SOLID).Extent() == 0)
    throw ServiceError("BAD_REQUEST", "shell needs a solid");
  const std::string name = req.value("name", "shell");
  const auto r = resolveEdges(src.faces, req["faces"].get<std::vector<std::string>>());
  if (!r.missing.empty()) {
    std::string list = r.missing[0];
    for (std::size_t i = 1; i < r.missing.size(); ++i) list += ", " + r.missing[i];
    throw ServiceError("NOT_FOUND", "missing faces: " + list);
  }
  const auto faces = subShapes(src.shape, TopAbs_FACE);
  TopTools_ListOfShape openFaces;
  for (int i : r.positions) openFaces.Append(faces(i + 1));
  BRepOffsetAPI_MakeThickSolid mk;
  mk.MakeThickSolidByJoin(src.shape, openFaces, -req["thickness"].get<double>(), 1e-6);
  mk.Build();
  if (!mk.IsDone()) throw ServiceError("CONSTRUCTION_FAILED", "shell failed");
  const TopoDS_Shape result = mk.Shape();
  // An open face becomes the rim and keeps its name; each wall gets an
  // inside face named after it.
  Names names = carryNames(
      mk, result, {{src.shape, src.faces}},
      [&](const TopTools_IndexedMapOfShape& out_faces,
          std::vector<std::optional<std::string>>& out) {
        for (int i = 1; i <= faces.Extent(); ++i)
          for (const auto& g : mk.Generated(faces(i))) {
            const int pos = out_faces.FindIndex(g);
            if (pos > 0 && !out[pos - 1])
              out[pos - 1] = name + "/inner:" + replaceAll(src.faces[i - 1], '|', '&');
          }
      },
      name + "/face");
  return {{"shape", keep(result, std::move(names))}};
}

/// Tilts faces about a neutral plane. Drafted faces keep their names.
json Kernel::draft(const json& req) {
  const Kept& src = get(req["shape"]);
  const auto r = resolveEdges(src.faces, req["faces"].get<std::vector<std::string>>());
  if (!r.missing.empty()) {
    std::string list = r.missing[0];
    for (std::size_t i = 1; i < r.missing.size(); ++i) list += ", " + r.missing[i];
    throw ServiceError("NOT_FOUND", "missing faces: " + list);
  }
  Frame f = frameOf(req["plane"]);
  f.o = f.o.Translated(f.n * req.value("offset", 0.0));
  const gp_Dir pull(f.n);
  const gp_Pln neutral(f.o, pull);
  const double angle = req["angle"].get<double>() * M_PI / 180;
  const auto faces = subShapes(src.shape, TopAbs_FACE);
  BRepOffsetAPI_DraftAngle op(src.shape);
  for (int i : r.positions) {
    op.Add(TopoDS::Face(faces(i + 1)), pull, angle, neutral);
    if (!op.AddDone())
      throw ServiceError("CONSTRUCTION_FAILED", "draft failed: " + src.faces[i] + " cannot be drafted");
  }
  op.Build();
  if (!op.IsDone()) throw ServiceError("CONSTRUCTION_FAILED", "draft failed");
  const TopoDS_Shape result = op.Shape();
  Names names = carryNames(
      op, result, {{src.shape, src.faces}},
      [&](const TopTools_IndexedMapOfShape& out_faces,
          std::vector<std::optional<std::string>>& out) {
        for (int i = 1; i <= faces.Extent(); ++i)
          for (const auto& g : op.Generated(faces(i))) {
            const int pos = out_faces.FindIndex(g);
            if (pos > 0 && !out[pos - 1]) out[pos - 1] = src.faces[i - 1];
          }
      },
      req.value("name", "draft") + "/face");
  return {{"shape", keep(result, std::move(names))}};
}

namespace {
/// The offset maker, with each face's own distance: the public API offsets every face alike.
struct FaceOffset : BRepOffsetAPI_MakeOffsetShape {
  void perform(const TopoDS_Shape& s, const std::vector<std::pair<TopoDS_Face, double>>& moves) {
    myOffsetShape.Initialize(s, 0.0, 1e-6, BRepOffset_Skin, Standard_False, Standard_False,
                             GeomAbs_Intersection, Standard_False);
    for (const auto& [f, d] : moves) myOffsetShape.SetOffsetOnFace(f, d);
    myOffsetShape.MakeOffsetShape();
    myLastUsedAlgo = OffsetAlgo_JOIN;
    if (!myOffsetShape.IsDone()) return;
    myShape = myOffsetShape.Shape();
    Done();
  }
};
}  // namespace

/// Moves faces along their normals; faces tangent to them follow.
json Kernel::offset(const json& req) {
  const Kept& src = get(req["shape"]);
  const auto r = resolveEdges(src.faces, req["faces"].get<std::vector<std::string>>());
  if (!r.missing.empty()) {
    std::string list = r.missing[0];
    for (std::size_t i = 1; i < r.missing.size(); ++i) list += ", " + r.missing[i];
    throw ServiceError("NOT_FOUND", "missing faces: " + list);
  }
  const double d = req["distance"].get<double>();
  const auto faces = subShapes(src.shape, TopAbs_FACE);
  std::vector<std::pair<TopoDS_Face, double>> moves;
  for (int i : r.positions) moves.emplace_back(TopoDS::Face(faces(i + 1)), d);
  FaceOffset op;
  try {
    op.perform(src.shape, moves);
  } catch (const Standard_Failure& e) {
    throw ServiceError("CONSTRUCTION_FAILED", std::string("offset failed: ") + e.GetMessageString());
  }
  if (!op.IsDone()) throw ServiceError("CONSTRUCTION_FAILED", "offset failed: a face moved past its neighbours");
  TopoDS_Shape result = op.Shape();
  // A skin offset of a solid comes back as a shell or compound round one solid.
  const auto solids = subShapes(result, TopAbs_SOLID);
  if (solids.Extent() == 1) result = solids(1);
  if (solids.Extent() != 1 || !BRepCheck_Analyzer(result).IsValid())
    throw ServiceError("CONSTRUCTION_FAILED", "offset failed: the result is not a valid solid");
  // Every face comes back, in order: the names carry over one for one.
  if (subShapes(result, TopAbs_FACE).Extent() != static_cast<int>(src.faces.size()))
    throw ServiceError("CONSTRUCTION_FAILED", "offset failed: a face moved past its neighbours");
  Names names = src.faces;
  return {{"shape", keep(result, std::move(names))}};
}

/// Takes faces out and closes the gap from the faces around them.
namespace {
/// Edges held by more than two faces: zero thickness, where material only touches.
int thinEdges(const TopoDS_Shape& s) {
  TopTools_IndexedDataMapOfShapeListOfShape map;
  TopExp::MapShapesAndAncestors(s, TopAbs_EDGE, TopAbs_FACE, map);
  int n = 0;
  for (int i = 1; i <= map.Extent(); ++i) {
    TopTools_IndexedMapOfShape faces;
    for (const auto& f : map(i)) faces.Add(f);
    if (faces.Extent() > 2) ++n;
  }
  return n;
}
}  // namespace

json Kernel::defeature(const json& req) {
  const Kept& src = get(req["shape"]);
  const auto r = resolveEdges(src.faces, req["faces"].get<std::vector<std::string>>());
  if (!r.missing.empty()) {
    std::string list = r.missing[0];
    for (std::size_t i = 1; i < r.missing.size(); ++i) list += ", " + r.missing[i];
    throw ServiceError("NOT_FOUND", "missing faces: " + list);
  }
  const auto faces = subShapes(src.shape, TopAbs_FACE);
  BRepAlgoAPI_Defeaturing op;
  op.SetShape(src.shape);
  for (int i : r.positions) op.AddFaceToRemove(faces(i + 1));
  op.SetRunParallel(Standard_False);
  op.SetToFillHistory(Standard_True);
  op.Build();
  if (!op.IsDone() || op.HasWarnings() || !BRepCheck_Analyzer(op.Shape()).IsValid())
    throw ServiceError("CONSTRUCTION_FAILED", "defeature failed: the faces around them can't close the gap");
  const TopoDS_Shape result = op.Shape();
  Names names = carryNames(
      op, result, {{src.shape, src.faces}},
      [](const TopTools_IndexedMapOfShape&, std::vector<std::optional<std::string>>&) {}, "defeature/face");
  return {{"shape", keep(result, std::move(names))}};
}

namespace {
gp_Vec vecOf(const json& v) { return {v[0].get<double>(), v[1].get<double>(), v[2].get<double>()}; }

/// A round face's axis, or nothing when the face is not a cylinder.
std::optional<gp_Ax1> roundAxis(const TopoDS_Face& f) {
  BRepAdaptor_Surface s(f);
  if (s.GetType() != GeomAbs_Cylinder) return std::nullopt;
  return s.Cylinder().Axis();
}

/// True when a face's surface turns about `axis` (cylinders, cones, tori).
bool onAxis(const TopoDS_Face& f, const gp_Ax1& axis) {
  BRepAdaptor_Surface s(f);
  gp_Ax1 a;
  switch (s.GetType()) {
    case GeomAbs_Cylinder: a = s.Cylinder().Axis(); break;
    case GeomAbs_Cone: a = s.Cone().Axis(); break;
    case GeomAbs_Torus: a = s.Torus().Axis(); break;
    default: return false;
  }
  return a.Direction().IsParallel(axis.Direction(), 1e-6) &&
         gp_Lin(axis).Distance(a.Location()) < 1e-6;
}

/// How far a face's corners reach from an axis.
double reachFrom(const TopoDS_Face& f, const gp_Ax1& axis) {
  double r = 0;
  for (TopExp_Explorer e(f, TopAbs_VERTEX); e.More(); e.Next())
    r = std::max(r, gp_Lin(axis).Distance(BRep_Tool::Pnt(TopoDS::Vertex(e.Current()))));
  return r;
}

/// The faces of a hole or boss around face `at` (1-based): joined faces that
/// share its axis, and flat faces square to it that stay within the round
/// faces around them (a bottom, a top, a counterbore seat).
std::set<int> coaxial(const TopoDS_Shape& s, const TopTools_IndexedMapOfShape& faces, int at,
                      const gp_Ax1& axis) {
  TopTools_IndexedDataMapOfShapeListOfShape map;
  TopExp::MapShapesAndAncestors(s, TopAbs_EDGE, TopAbs_FACE, map);
  std::vector<std::set<int>> near(faces.Extent() + 1);
  for (int e = 1; e <= map.Extent(); ++e) {
    std::vector<int> held;
    for (const auto& f : map(e)) held.push_back(faces.FindIndex(f));
    for (int a : held)
      for (int b : held)
        if (a != b && a > 0 && b > 0) near[a].insert(b);
  }
  auto round = [&](int i) { return onAxis(TopoDS::Face(faces(i)), axis); };
  auto closes = [&](int j) {
    BRepAdaptor_Surface sj(TopoDS::Face(faces(j)));
    if (sj.GetType() != GeomAbs_Plane ||
        !sj.Plane().Axis().Direction().IsParallel(axis.Direction(), 1e-6))
      return false;
    double r = 0;
    for (int k : near[j])
      if (round(k)) r = std::max(r, reachFrom(TopoDS::Face(faces(k)), axis));
    return reachFrom(TopoDS::Face(faces(j)), axis) <= r + 1e-6;
  };
  std::set<int> region{at};
  for (bool grew = true; grew;) {
    grew = false;
    for (int i : std::vector<int>(region.begin(), region.end()))
      for (int j : near[i])
        if (!region.count(j) && (round(j) || closes(j))) region.insert(j), grew = true;
  }
  return region;
}

/// A few points inside a face: its middle and a grid across its bounds.
std::vector<gp_Pnt> facePoints(const TopoDS_Face& f) {
  std::vector<gp_Pnt> all{centreOf(f, true)};
  double u0, u1, v0, v1;
  BRepTools::UVBounds(f, u0, u1, v0, v1);
  BRepAdaptor_Surface s(f);
  for (double a : {0.25, 0.5, 0.75})
    for (double b : {0.25, 0.5, 0.75}) all.push_back(s.Value(u0 + (u1 - u0) * a, v0 + (v1 - v0) * b));
  std::vector<gp_Pnt> out;
  for (const auto& p : all) {
    BRepExtrema_DistShapeShape d(BRepBuilderAPI_MakeVertex(p).Vertex(), f);
    if (d.IsDone() && d.Value() < 1e-7) out.push_back(p);
  }
  return out;
}
}  // namespace

/// Lines a face up with a reference face, plane or axis. Faces keep their names.
json Kernel::align(const json& req) {
  const Kept& src = get(req["shape"]);
  const json& ref = req["reference"];
  const std::string faceName = req["face"];
  std::vector<std::string> wanted{faceName};
  if (ref.contains("face")) wanted.push_back(ref["face"]);
  const auto r = resolveEdges(src.faces, wanted);
  if (!r.missing.empty()) {
    std::string list = r.missing[0];
    for (std::size_t i = 1; i < r.missing.size(); ++i) list += ", " + r.missing[i];
    throw ServiceError("NOT_FOUND", "missing faces: " + list);
  }
  const auto faces = subShapes(src.shape, TopAbs_FACE);
  const int at = r.positions[0] + 1;
  const TopoDS_Face face = TopoDS::Face(faces(at));
  auto solids = [](const TopoDS_Shape& s) { return subShapes(s, TopAbs_SOLID).Extent(); };
  auto unchanged = [&] { return json{{"shape", keep(BRepBuilderAPI_Copy(src.shape).Shape(), src.faces)}}; };

  if (req["to"] != "concentric") {
    auto flat = [](const TopoDS_Face& f, const std::string& name) {
      if (BRepAdaptor_Surface(f).GetType() != GeomAbs_Plane) throw ServiceError("BAD_REQUEST", name + " is not flat");
      return gp_Vec(normalOf(f));
    };
    const gp_Vec nF = flat(face, faceName);
    const gp_Vec ref_n = ref.contains("face") ? flat(TopoDS::Face(faces(r.positions[1] + 1)), ref["face"])
                                              : vecOf(ref["normal"]).Normalized();
    gp_Vec nT;
    if (req["to"] == "parallel") {
      const double d = nF.Dot(ref_n);
      if (std::abs(d) < 1e-9) throw ServiceError("BAD_REQUEST", faceName + " is square to the reference");
      nT = ref_n * (d > 0 ? 1.0 : -1.0);
    } else {
      const gp_Vec along = nF - ref_n * nF.Dot(ref_n);
      if (along.Magnitude() < 1e-9) throw ServiceError("BAD_REQUEST", faceName + " is parallel to the reference");
      nT = along.Normalized();
    }
    if (std::acos(std::clamp(nF.Dot(nT), -1.0, 1.0)) < 1e-9) return unchanged();
    // The face turns about k, a line in its plane through its middle. A draft
    // pivots about where the face crosses its neutral plane and leaves the face
    // at `angle` to the pull, so pick a pull square to k at that angle to nT.
    const gp_Vec k = nF.Crossed(nT).Normalized();
    const gp_Vec u = nT.Crossed(k).Normalized();
    const gp_Pnt c = centreOf(face, true);
    std::string last = "the face runs into the part";
    for (double angle : {0.5, -0.5, 0.2, -0.2}) {
      const gp_Dir pull(u * std::cos(angle) + nT * std::sin(angle));
      try {
        BRepOffsetAPI_DraftAngle op(src.shape);
        op.Add(face, pull, angle, gp_Pln(c, pull));
        if (!op.AddDone()) continue;
        op.Build();
        if (!op.IsDone()) continue;
        const TopoDS_Shape result = op.Shape();
        if (!BRepCheck_Analyzer(result).IsValid() || solids(result) != solids(src.shape)) continue;
        Names names = carryNames(
            op, result, {{src.shape, src.faces}},
            [&](const TopTools_IndexedMapOfShape& out_faces, std::vector<std::optional<std::string>>& out) {
              for (int i = 1; i <= faces.Extent(); ++i)
                for (const auto& g : op.Generated(faces(i))) {
                  const int pos = out_faces.FindIndex(g);
                  if (pos > 0 && !out[pos - 1]) out[pos - 1] = src.faces[i - 1];
                }
            },
            "align/face");
        // A turn too far can leave a valid solid with the face somewhere else.
        const auto after = subShapes(result, TopAbs_FACE);
        const auto it = std::find(names.begin(), names.end(), faceName);
        if (it == names.end()) continue;
        const TopoDS_Face moved = TopoDS::Face(after(int(it - names.begin()) + 1));
        if (BRepAdaptor_Surface(moved).GetType() != GeomAbs_Plane ||
            gp_Vec(normalOf(moved)).Dot(nT) < 1 - 1e-9)
          continue;
        return {{"shape", keep(result, std::move(names))}};
      } catch (const Standard_Failure& e) {
        last = e.GetMessageString() ? e.GetMessageString() : "draft failed";
      }
    }
    throw ServiceError("CONSTRUCTION_FAILED", "align failed: " + last);
  }

  // Concentric: fill the hole or boss in, work it out as the difference, move
  // it and take it away or add it again.
  const auto own = roundAxis(face);
  if (!own) throw ServiceError("BAD_REQUEST", faceName + " is not round");
  gp_Ax1 target;
  if (ref.contains("face")) {
    const auto t = roundAxis(TopoDS::Face(faces(r.positions[1] + 1)));
    if (!t) throw ServiceError("BAD_REQUEST", ref["face"].get<std::string>() + " is not round");
    target = *t;
  } else {
    const json& a = ref["axis"];
    target = gp_Ax1(gp_Pnt(vecOf(a["origin"]).XYZ()), gp_Dir(vecOf(a["direction"])));
  }
  if (!own->Direction().IsParallel(target.Direction(), 1e-6))
    throw ServiceError("BAD_REQUEST", faceName + " and the reference point different ways");
  const gp_Vec gap(own->Location(), target.Location());
  const gp_Vec dir(own->Direction());
  const gp_Vec shift = gap - dir * gap.Dot(dir);
  if (shift.Magnitude() < 1e-9) return unchanged();

  const std::set<int> region = coaxial(src.shape, faces, at, *own);
  if (int(region.size()) == faces.Extent())
    throw ServiceError("BAD_REQUEST", faceName + " is the whole body: move the body instead");
  BRepAlgoAPI_Defeaturing fill;
  fill.SetShape(src.shape);
  for (int i : region) fill.AddFaceToRemove(faces(i));
  fill.SetRunParallel(Standard_False);
  fill.Build();
  if (!fill.IsDone() || fill.HasWarnings())
    throw ServiceError("CONSTRUCTION_FAILED", "align failed: the faces around it can't close the gap");
  const TopoDS_Shape filled = fill.Shape();
  auto volume = [](const TopoDS_Shape& s) {
    GProp_GProps p;
    BRepGProp::VolumeProperties(s, p);
    return p.Mass();
  };
  const bool hole = volume(filled) > volume(src.shape);
  TopoDS_Shape out;
  try {
    const TopoDS_Shape lump =
        hole ? BRepAlgoAPI_Cut(filled, src.shape).Shape() : BRepAlgoAPI_Cut(src.shape, filled).Shape();
    gp_Trsf t;
    t.SetTranslation(shift);
    const TopoDS_Shape moved = BRepBuilderAPI_Transform(lump, t, true).Shape();
    const TopoDS_Shape joined =
        hole ? BRepAlgoAPI_Cut(filled, moved).Shape() : BRepAlgoAPI_Fuse(filled, moved).Shape();
    // Filling and cutting leaves seams where the hole was: merge them away.
    ShapeUpgrade_UnifySameDomain unify(joined, Standard_True, Standard_True, Standard_True);
    unify.Build();
    out = unify.Shape();
  } catch (const Standard_Failure& e) {
    throw ServiceError("CONSTRUCTION_FAILED",
                       std::string("align failed: ") + (e.GetMessageString() ? e.GetMessageString() : "boolean"));
  }
  if (out.IsNull() || !BRepCheck_Analyzer(out).IsValid() || solids(out) != solids(src.shape))
    throw ServiceError("CONSTRUCTION_FAILED", "align failed: the moved face runs into the part");
  // Name result faces by points sampled inside each source face, moved along
  // with the region.
  struct Sample {
    std::string name;
    GeomAbs_SurfaceType kind;
    std::vector<TopoDS_Vertex> pts;
  };
  std::vector<Sample> samples;
  for (int i = 1; i <= faces.Extent(); ++i) {
    const TopoDS_Face f = TopoDS::Face(faces(i));
    const gp_Vec by = region.count(i) ? shift : gp_Vec(0, 0, 0);
    Sample s{src.faces[i - 1], BRepAdaptor_Surface(f).GetType(), {}};
    for (const auto& p : facePoints(f)) s.pts.push_back(BRepBuilderAPI_MakeVertex(p.Translated(by)).Vertex());
    samples.push_back(std::move(s));
  }
  const auto result = subShapes(out, TopAbs_FACE);
  std::set<std::string> used;
  Names names;
  for (int i = 1; i <= result.Extent(); ++i) {
    const TopoDS_Face f = TopoDS::Face(result(i));
    const auto kind = BRepAdaptor_Surface(f).GetType();
    std::string name = "align/face";
    for (const auto& s : samples) {
      if (used.count(s.name) || s.kind != kind) continue;
      const bool hit = std::any_of(s.pts.begin(), s.pts.end(), [&](const TopoDS_Vertex& v) {
        BRepExtrema_DistShapeShape d(v, f);
        return d.IsDone() && d.Value() < 1e-6;
      });
      if (hit) {
        name = s.name;
        used.insert(name);
        break;
      }
    }
    names.push_back(name);
  }
  return {{"shape", keep(out, dedupe(result, true, std::move(names)))}};
}

/// Swaps a flat face for a smooth one through its edges: fills the edges with
/// a surface through a point `height` off the face's middle, closes it with a
/// copy of the face, and adds or takes away that cap.
json Kernel::bulge(const json& req) {
  const Kept& src = get(req["shape"]);
  const std::string faceName = req["face"];
  const std::string name = req.value("name", "bulge");
  const double h = req["height"].get<double>();
  const auto r = resolveEdges(src.faces, {faceName});
  if (!r.missing.empty()) throw ServiceError("NOT_FOUND", "missing faces: " + faceName);
  const TopoDS_Face face = TopoDS::Face(subShapes(src.shape, TopAbs_FACE)(r.positions[0] + 1));
  BRepAdaptor_Surface surf(face);
  if (surf.GetType() != GeomAbs_Plane) throw ServiceError("BAD_REQUEST", faceName + " is not flat");
  if (subShapes(face, TopAbs_WIRE).Extent() != 1)
    throw ServiceError("BAD_REQUEST", faceName + " has holes");
  double u0, u1, v0, v1;
  BRepTools::UVBounds(face, u0, u1, v0, v1);
  BRepLProp_SLProps props(surf, (u0 + u1) / 2, (v0 + v1) / 2, 1, 1e-7);
  gp_Dir n = props.Normal();
  if (face.Orientation() == TopAbs_REVERSED) n.Reverse();
  GProp_GProps area;
  BRepGProp::SurfaceProperties(face, area);
  const gp_Pnt top = area.CentreOfMass().Translated(gp_Vec(n) * h);

  const TopoDS_Face flat = TopoDS::Face(BRepBuilderAPI_Copy(face).Shape());
  TopoDS_Shape cap;
  try {
    BRepOffsetAPI_MakeFilling fill;
    for (TopExp_Explorer e(flat, TopAbs_EDGE); e.More(); e.Next())
      fill.Add(TopoDS::Edge(e.Current()), GeomAbs_C0);
    fill.Add(top);
    fill.Build();
    if (!fill.IsDone()) throw ServiceError("CONSTRUCTION_FAILED", "bulge failed");
    BRepBuilderAPI_Sewing sew(1e-4);
    sew.Add(flat);
    sew.Add(fill.Shape());
    sew.Perform();
    TopExp_Explorer shell(sew.SewedShape(), TopAbs_SHELL);
    if (!shell.More()) throw ServiceError("CONSTRUCTION_FAILED", "bulge failed");
    BRepBuilderAPI_MakeSolid solid(TopoDS::Shell(shell.Current()));
    cap = solid.Solid();
    GProp_GProps vol;
    BRepGProp::VolumeProperties(cap, vol);
    if (vol.Mass() < 0) cap.Reverse();
  } catch (const Standard_Failure& e) {
    throw ServiceError("CONSTRUCTION_FAILED", std::string("bulge failed: ") + e.GetMessageString());
  }
  // Name the cap's faces: the flat copy after the face, the new one /top.
  Names capNames;
  const auto capFaces = subShapes(cap, TopAbs_FACE);
  for (int i = 1; i <= capFaces.Extent(); ++i)
    capNames.push_back(BRepAdaptor_Surface(TopoDS::Face(capFaces(i))).GetType() == GeomAbs_Plane
                           ? faceName
                           : name + "/top");

  TopTools_ListOfShape args, tools;
  args.Append(src.shape);
  tools.Append(cap);
  std::unique_ptr<BRepAlgoAPI_BooleanOperation> op;
  if (h > 0)
    op = std::make_unique<BRepAlgoAPI_Fuse>();
  else
    op = std::make_unique<BRepAlgoAPI_Cut>();
  op->SetArguments(args);
  op->SetTools(tools);
  op->SetFuzzyValue(1e-4);
  op->Build();
  if (!op->IsDone() || op->HasErrors()) throw ServiceError("CONSTRUCTION_FAILED", "bulge failed");
  op->SimplifyResult(Standard_True, Standard_True, 1e-6);
  const TopoDS_Shape result = op->Shape();
  Names names = carryNames(
      *op, result, {{src.shape, src.faces}, {cap, capNames}}, [](const auto&, auto&) {},
      name + "/top");
  // One more curved face than before: the same feature may have bulged others.
  auto tops = [&](const Names& list) {
    return std::count_if(list.begin(), list.end(),
                         [&](const std::string& n) { return baseName(n) == name + "/top"; });
  };
  if (tops(names) <= tops(src.faces) || !BRepCheck_Analyzer(result).IsValid() ||
      subShapes(result, TopAbs_SOLID).Extent() != subShapes(src.shape, TopAbs_SOLID).Extent())
    throw ServiceError("CONSTRUCTION_FAILED", "bulge failed: the new face runs into the part");
  return {{"shape", keep(result, std::move(names))}};
}

/// Cuts an ISO metric thread into a cylindrical face, along its whole length.
json Kernel::thread(const json& req) {
  const Kept& src = get(req["shape"]);
  const std::string faceName = req["face"];
  const std::string name = req.value("name", "thread");
  const auto r = resolveEdges(src.faces, {faceName});
  if (!r.missing.empty()) throw ServiceError("NOT_FOUND", "missing faces: " + faceName);
  const TopoDS_Face face = TopoDS::Face(subShapes(src.shape, TopAbs_FACE)(r.positions[0] + 1));
  BRepAdaptor_Surface surf(face);
  if (surf.GetType() != GeomAbs_Cylinder) throw ServiceError("BAD_REQUEST", faceName + " is not round");
  const gp_Ax3 pos = surf.Cylinder().Position();
  const gp_Dir axis = pos.Direction();
  double u0, u1, v0, v1;
  BRepTools::UVBounds(face, u0, u1, v0, v1);
  // The normal points out of the material: away from the axis on a shaft.
  BRepLProp_SLProps props(surf, (u0 + u1) / 2, (v0 + v1) / 2, 1, 1e-7);
  gp_Dir n = props.Normal();
  if (face.Orientation() == TopAbs_REVERSED) n.Reverse();
  const gp_Pnt onAxis = pos.Location().Translated(gp_Vec(axis) * ((v0 + v1) / 2));
  const bool inside = gp_Vec(n).Dot(gp_Vec(onAxis, props.Value())) < 0;

  // ISO metric basic profile: 5/8 of the fundamental triangle deep, flats of
  // pitch/8 at the major radius and pitch/4 at the minor.
  const double pitch = req["pitch"].get<double>();
  const double radius = surf.Cylinder().Radius();
  const double depth = 5.0 / 8 * std::sqrt(3.0) * pitch / 2;
  const double root = inside ? radius + depth : radius - depth;
  const double coverHalf = inside ? 3 * pitch / 8 : 7 * pitch / 16;
  const double rootHalf = inside ? pitch / 16 : pitch / 8;
  if (root <= 0) throw ServiceError("BAD_REQUEST", "the pitch is too coarse for this face");
  // Carry the flanks a little past the cover so no groove face lies on the
  // face, staying clear of the next turn.
  const double outer = radius + 0.1 * (radius - root);
  const double outerHalf = coverHalf + 0.1 * (coverHalf - rootHalf);

  // Wind a turn past each end, then trim flat level with the face's ends.
  const TopoDS_Solid wound = threadGroove(pos, pitch, outer, root, outerHalf, rootHalf,
                                          v0 - 1.25 * pitch, v1 - v0 + 2.5 * pitch);
  // A seam away from the groove's own start keeps the trim clear of it.
  const gp_Dir seam = pos.XDirection().Rotated(pos.Axis(), 0.6);
  const TopoDS_Shape slab =
      BRepPrimAPI_MakeCylinder(gp_Ax2(pos.Location().Translated(gp_Vec(axis) * v0), axis, seam),
                               std::max(outer, root) + pitch, v1 - v0)
          .Shape();
  BRepAlgoAPI_Common trim(wound, slab);
  if (!trim.IsDone() || trim.HasErrors()) throw ServiceError("CONSTRUCTION_FAILED", "thread failed");
  const TopoDS_Shape groove = trim.Shape();

  // Name the groove's faces by where they lie; any crest left keeps the face's name.
  const auto gFaces = subShapes(groove, TopAbs_FACE);
  Names names;
  for (int i = 1; i <= gFaces.Extent(); ++i) {
    const TopoDS_Face g = TopoDS::Face(gFaces(i));
    BRepAdaptor_Surface gs(g);
    if (gs.GetType() == GeomAbs_Plane) {
      names.push_back(name + "/end");
      continue;
    }
    if (gs.GetType() == GeomAbs_Cylinder) {
      const bool isRoot = std::abs(gs.Cylinder().Radius() - root) < 1e-6 * (1 + root);
      names.push_back(isRoot ? name + "/root" : faceName);
      continue;
    }
    double a0, a1, b0, b1;
    BRepTools::UVBounds(g, a0, a1, b0, b1);
    BRepLProp_SLProps gp(gs, (a0 + a1) / 2, (b0 + b1) / 2, 1, 1e-7);
    gp_Dir gn = gp.Normal();
    if (g.Orientation() == TopAbs_REVERSED) gn.Reverse();
    // Out of the groove, the lower flank faces down the axis.
    names.push_back(name + (gn.Dot(axis) < 0 ? "/flank:lower" : "/flank:upper"));
  }
  std::vector<Kept> tools{{groove, std::move(names)}};
  if (req.value("leadIn", false)) {
    // Faces across each end of the round face.
    TopTools_IndexedDataMapOfShapeListOfShape edgeFaces;
    TopExp::MapShapesAndAncestors(src.shape, TopAbs_EDGE, TopAbs_FACE, edgeFaces);
    const double tol = 1e-6 * (1 + radius);
    // Open: the flat face across the end stays inside a shaft's circle, or
    // reaches outside a bore's. A shoulder or a blind hole's floor is not.
    auto open = [&](double v) {
      const gp_Pnt end = pos.Location().Translated(gp_Vec(axis) * v);
      for (TopExp_Explorer ex(face, TopAbs_EDGE); ex.More(); ex.Next()) {
        for (const auto& nb : edgeFaces.FindFromKey(ex.Current())) {
          if (nb.IsSame(face) || BRepAdaptor_Surface(TopoDS::Face(nb)).GetType() != GeomAbs_Plane)
            continue;
          bool level = true, any = false;
          double far = 0;
          for (TopExp_Explorer vx(nb, TopAbs_VERTEX); vx.More(); vx.Next()) {
            const gp_Vec d(end, BRep_Tool::Pnt(TopoDS::Vertex(vx.Current())));
            const double along = d.Dot(gp_Vec(axis));
            if (std::abs(along) > tol) level = false;
            far = std::max(far, (d - gp_Vec(axis) * along).Magnitude());
            any = true;
          }
          if (level && any) return inside ? far > radius + tol : far <= radius + tol;
        }
      }
      return false;
    };
    const double e = std::max(0.01, depth * 0.1);
    using Pt = std::array<double, 2>;
    const std::array<Pt, 3> pts =
        inside ? std::array<Pt, 3>{Pt{root + e, -e}, Pt{radius - e, -e}, Pt{radius - e, depth + e}}
               : std::array<Pt, 3>{Pt{root - e, -e}, Pt{radius + e, depth + e}, Pt{radius + e, -e}};
    const int hyp = inside ? 2 : 0;
    json segs = json::array();
    for (int i = 0; i < 3; ++i) {
      const Pt& a = pts[i];
      const Pt& b = pts[(i + 1) % 3];
      segs.push_back({{"kind", "line"},
                      {"from", {a[0], a[1]}},
                      {"to", {b[0], b[1]}},
                      {"tag", i == hyp ? std::string("lead") : "s" + std::to_string(i)}});
    }
    for (const auto& [v, inward] : {std::pair{v0, gp_Vec(axis)}, std::pair{v1, -gp_Vec(axis)}}) {
      if (!open(v)) continue;
      const gp_Pnt o = pos.Location().Translated(gp_Vec(axis) * v);
      const gp_Vec radial(pos.XDirection());
      const Frame f{o, radial, inward, radial.Crossed(inward)};
      Kept lead = sweep({{{"kind", "segments"}, {"segments", segs}}}, f, name,
                        [&](const TopoDS_Face& tri) {
                          return std::make_unique<BRepPrimAPI_MakeRevol>(
                              tri, gp_Ax1(o, gp_Dir(inward)), 2 * M_PI);
                        });
      for (auto& n : lead.faces)
        if (n.find(":lead") != std::string::npos) n = name + "/lead";
      tools.push_back(std::move(lead));
    }
  }
  Kept out = cutAll(src, tools, false);
  return {{"shape", keep(out.shape, std::move(out.faces))}};
}

json Kernel::tessellate(const json& req) {
  const Kept& k = get(req["shape"]);
  const double tol = req.value("tolerance", 0.05);
  BRepMesh_IncrementalMesh mesh(k.shape, tol, Standard_False, 0.3, Standard_False);

  std::vector<float> positions, normals, edges;
  std::vector<std::uint32_t> indices, faceRanges, edgeRanges;
  json faceNames = json::array(), edgeNamesOut = json::array();

  const auto faces = subShapes(k.shape, TopAbs_FACE);
  for (int fi = 1; fi <= faces.Extent(); ++fi) {
    const TopoDS_Face face = TopoDS::Face(faces(fi));
    TopLoc_Location loc;
    const Handle(Poly_Triangulation) tri = BRep_Tool::Triangulation(face, loc);
    if (tri.IsNull()) continue;
    const bool reversed = face.Orientation() == TopAbs_REVERSED;
    const gp_Trsf trsf = loc.Transformation();
    BRepAdaptor_Surface surf(face, Standard_False);
    const auto base = static_cast<std::uint32_t>(positions.size() / 3);
    for (int i = 1; i <= tri->NbNodes(); ++i) {
      const gp_Pnt p = tri->Node(i).Transformed(trsf);
      positions.insert(positions.end(), {float(p.X()), float(p.Y()), float(p.Z())});
      gp_Dir n(0, 0, 1);
      if (tri->HasUVNodes()) {
        const gp_Pnt2d uv = tri->UVNode(i);
        BRepLProp_SLProps props(surf, uv.X(), uv.Y(), 1, 1e-7);
        if (props.IsNormalDefined()) n = props.Normal();
      }
      if (reversed) n.Reverse();
      normals.insert(normals.end(), {float(n.X()), float(n.Y()), float(n.Z())});
    }
    const auto first = static_cast<std::uint32_t>(indices.size());
    for (int t = 1; t <= tri->NbTriangles(); ++t) {
      int a, b, c;
      tri->Triangle(t).Get(a, b, c);
      if (reversed) std::swap(b, c);
      indices.insert(indices.end(), {base + a - 1, base + b - 1, base + c - 1});
    }
    faceRanges.insert(faceRanges.end(),
                      {first, static_cast<std::uint32_t>(indices.size()) - first});
    faceNames.push_back(fi - 1 < static_cast<int>(k.faces.size()) ? k.faces[fi - 1] : "face");
  }

  const Names eNames = edgeNames(k.shape, k.faces);
  const auto edgeMap = subShapes(k.shape, TopAbs_EDGE);
  for (int ei = 1; ei <= edgeMap.Extent(); ++ei) {
    const TopoDS_Edge edge = TopoDS::Edge(edgeMap(ei));
    if (BRep_Tool::Degenerated(edge)) continue;
    BRepAdaptor_Curve curve(edge);
    GCPnts_QuasiUniformDeflection pts(curve, tol);
    if (!pts.IsDone() || pts.NbPoints() < 2) continue;
    const auto first = static_cast<std::uint32_t>(edges.size() / 6);
    for (int i = 1; i < pts.NbPoints(); ++i) {
      const gp_Pnt a = pts.Value(i), b = pts.Value(i + 1);
      edges.insert(edges.end(), {float(a.X()), float(a.Y()), float(a.Z()), float(b.X()),
                                 float(b.Y()), float(b.Z())});
    }
    edgeRanges.insert(edgeRanges.end(),
                      {first, static_cast<std::uint32_t>(edges.size() / 6) - first});
    edgeNamesOut.push_back(eNames[ei - 1]);
  }

  return {{"positions", bytes(positions, "f32")},   {"normals", bytes(normals, "f32")},
          {"indices", bytes(indices, "u32")},       {"edges", bytes(edges, "f32")},
          {"faceRanges", bytes(faceRanges, "u32")}, {"faceNames", faceNames},
          {"edgeRanges", bytes(edgeRanges, "u32")}, {"edgeNames", edgeNamesOut}};
}

json Kernel::compose(const json& req) {
  BRep_Builder builder;
  TopoDS_Compound out;
  builder.MakeCompound(out);
  Names names;
  for (const auto& p : req["parts"]) {
    const Kept& k = get(p["shape"]);
    const json& q = p["rotation"];
    const json& t = p["position"];
    gp_Trsf trsf;
    trsf.SetRotation(gp_Quaternion(q[0].get<double>(), q[1].get<double>(), q[2].get<double>(),
                                   q[3].get<double>()));
    trsf.SetTranslationPart(gp_Vec(t[0].get<double>(), t[1].get<double>(), t[2].get<double>()));
    builder.Add(out, k.shape.Moved(TopLoc_Location(trsf)));
    const std::string prefix = p.value("prefix", "");
    for (const auto& n : k.faces) names.push_back(prefix + n);
  }
  names = dedupe(subShapes(out, TopAbs_FACE), true, std::move(names));
  return {{"shape", keep(out, std::move(names))}};
}

json Kernel::importStep(const json& req) {
  TempFile file(".step");
  {
    std::ofstream out(file.path, std::ios::binary);
    out << req["data"].get<std::string>();
  }
  STEPControl_Reader reader;
  if (reader.ReadFile(file.path.string().c_str()) != IFSelect_RetDone)
    throw ServiceError("BAD_REQUEST", "could not read this STEP file");
  reader.TransferRoots();
  const TopoDS_Shape read = reader.OneShape();
  const auto solids = read.IsNull() ? TopTools_IndexedMapOfShape() : subShapes(read, TopAbs_SOLID);
  if (solids.Extent() == 0) throw ServiceError("BAD_REQUEST", "no solids in this STEP file");
  TopoDS_Shape shape;
  if (solids.Extent() == 1) {
    shape = solids(1);
  } else {
    BRep_Builder builder;
    TopoDS_Compound all;
    builder.MakeCompound(all);
    for (int i = 1; i <= solids.Extent(); ++i) builder.Add(all, solids(i));
    shape = all;
  }
  // Bring the file's up axis to +Z: Y up turns a quarter about X, X up a quarter about -Y.
  const std::string up = req.value("up", "Z");
  if (up != "Z") {
    gp_Trsf trsf;
    if (up == "Y")
      trsf.SetRotation(gp_Ax1(gp_Pnt(0, 0, 0), gp_Dir(1, 0, 0)), M_PI / 2);
    else
      trsf.SetRotation(gp_Ax1(gp_Pnt(0, 0, 0), gp_Dir(0, 1, 0)), -M_PI / 2);
    shape = BRepBuilderAPI_Transform(shape, trsf, Standard_True).Shape();
  }
  const std::string name = req.value("name", "import");
  const int count = subShapes(shape, TopAbs_FACE).Extent();
  Names names;
  for (int i = 1; i <= count; ++i) names.push_back(name + "/face:" + std::to_string(i));
  return {{"shape", keep(shape, std::move(names))}};
}

/// A moved copy that keeps its face names.
json Kernel::move(const json& req) {
  const Kept& k = get(req["shape"]);
  const json& q = req["rotation"];
  const json& t = req["position"];
  gp_Trsf trsf;
  trsf.SetRotation(
      gp_Quaternion(q[0].get<double>(), q[1].get<double>(), q[2].get<double>(), q[3].get<double>()));
  trsf.SetTranslationPart(gp_Vec(t[0].get<double>(), t[1].get<double>(), t[2].get<double>()));
  Names names = k.faces;
  return {{"shape", keep(k.shape.Moved(TopLoc_Location(trsf)), std::move(names))}};
}

json Kernel::reflect(const json& req) {
  const Kept& k = get(req["shape"]);
  const std::string plane = req["plane"];
  const gp_Dir normal = plane == "XY" ? gp_Dir(0, 0, 1) : plane == "XZ" ? gp_Dir(0, 1, 0) : gp_Dir(1, 0, 0);
  gp_Trsf trsf;
  trsf.SetMirror(gp_Ax2(gp_Pnt(0, 0, 0), normal));
  // A real copy: a mirrored location would leave the solid inside out.
  BRepBuilderAPI_Transform copy(k.shape, trsf, true);
  Names names = k.faces;
  return {{"shape", keep(copy.Shape(), std::move(names))}};
}

json Kernel::project(const json& req) {
  const Kept& k = get(req["shape"]);
  const json& t = req["toward"];
  const json& x = req["right"];
  const gp_Ax2 view(gp_Pnt(0, 0, 0), gp_Dir(t[0].get<double>(), t[1].get<double>(), t[2].get<double>()),
                    gp_Dir(x[0].get<double>(), x[1].get<double>(), x[2].get<double>()));
  Handle(HLRBRep_Algo) algo = new HLRBRep_Algo();
  algo->Add(k.shape);
  algo->Projector(HLRAlgo_Projector(view));
  algo->Update();
  algo->Hide();
  HLRBRep_HLRToShape lines(algo);
  const double tol = req.value("tolerance", 0.05);
  // Tangent ("smooth") edges are left out, as drawings usually do.
  const auto segments = [&](std::initializer_list<TopoDS_Shape> parts) {
    std::vector<float> out;
    for (const TopoDS_Shape& s : parts) {
      if (s.IsNull()) continue;
      const auto edges = subShapes(s, TopAbs_EDGE);
      for (int i = 1; i <= edges.Extent(); ++i) {
        BRepAdaptor_Curve curve(TopoDS::Edge(edges(i)));
        GCPnts_QuasiUniformDeflection pts(curve, tol);
        if (!pts.IsDone()) continue;
        for (int j = 1; j < pts.NbPoints(); ++j) {
          const gp_Pnt a = pts.Value(j), b = pts.Value(j + 1);
          out.insert(out.end(), {float(a.X()), float(a.Y()), float(b.X()), float(b.Y())});
        }
      }
    }
    return out;
  };
  return {{"visible", bytes(segments({lines.VCompound(), lines.OutLineVCompound()}), "f32")},
          {"hidden", bytes(segments({lines.HCompound(), lines.OutLineHCompound()}), "f32")}};
}

namespace {
/// A box that always holds a face, found without searching its surface. A
/// spline patch stays inside the box of its control points, which for a fillet
/// ends level with the faces it joins; anything else gets Open CASCADE's box.
Bnd_Box looseBox(const TopoDS_Face& face) {
  Bnd_Box box;
  BRepAdaptor_Surface s(face, Standard_False);
  if (s.GetType() == GeomAbs_BSplineSurface && !s.IsUPeriodic() && !s.IsVPeriodic()) {
    const Handle(Geom_BSplineSurface) patch =
        Handle(Geom_BSplineSurface)::DownCast(s.BSpline()->Copy());
    double u0, u1, v0, v1, su0, su1, sv0, sv1;
    BRepTools::UVBounds(face, u0, u1, v0, v1);
    patch->Bounds(su0, su1, sv0, sv1);
    u0 = std::max(u0, su0), u1 = std::min(u1, su1);
    v0 = std::max(v0, sv0), v1 = std::min(v1, sv1);
    if (u1 - u0 > 1e-9 && v1 - v0 > 1e-9) {
      patch->Segment(u0, u1, v0, v1);
      for (int i = 1; i <= patch->NbUPoles(); ++i)
        for (int j = 1; j <= patch->NbVPoles(); ++j) box.Add(patch->Pole(i, j));
      return box;
    }
  }
  BRepBndLib::Add(face, box, Standard_False);
  return box;
}

/// The exact box of a shape, as BRepBndLib::AddOptimal gives it. That searches
/// every curved face for its extremes, which took most of a rebuild on parts
/// with many fillets. Few of them reach past the rest of the part, so take the
/// simple faces first and skip each other face whose loose box adds nothing.
Bnd_Box exactBox(const TopoDS_Shape& shape) {
  Bnd_Box box;
  const auto faces = subShapes(shape, TopAbs_FACE);
  if (faces.Extent() == 0) {
    BRepBndLib::AddOptimal(shape, box, Standard_False, Standard_False);
    return box;
  }
  std::vector<int> curved;
  for (int i = 1; i <= faces.Extent(); ++i) {
    const auto type = BRepAdaptor_Surface(TopoDS::Face(faces(i)), Standard_False).GetType();
    if (type == GeomAbs_Plane || type == GeomAbs_Cylinder || type == GeomAbs_Cone)
      BRepBndLib::AddOptimal(faces(i), box, Standard_False, Standard_False);
    else
      curved.push_back(i);
  }
  for (int i : curved) {
    if (!box.IsVoid()) {
      const Bnd_Box loose = looseBox(TopoDS::Face(faces(i)));
      if (!loose.IsVoid() && !loose.IsOpen()) {
        const gp_Pnt lo = box.CornerMin(), hi = box.CornerMax();
        const gp_Pnt a = loose.CornerMin(), b = loose.CornerMax();
        constexpr double tol = 1e-9;
        if (a.X() >= lo.X() - tol && a.Y() >= lo.Y() - tol && a.Z() >= lo.Z() - tol &&
            b.X() <= hi.X() + tol && b.Y() <= hi.Y() + tol && b.Z() <= hi.Z() + tol)
          continue;
      }
    }
    BRepBndLib::AddOptimal(faces(i), box, Standard_False, Standard_False);
  }
  return box;
}
}  // namespace

json Kernel::measure(const json& req) {
  const Kept& k = get(req["shape"]);
  GProp_GProps props;
  BRepGProp::VolumeProperties(k.shape, props);
  const Bnd_Box box = exactBox(k.shape);
  double x0, y0, z0, x1, y1, z1;
  box.Get(x0, y0, z0, x1, y1, z1);
  return {{"volume", props.Mass()},
          {"bbox", {{"min", {x0, y0, z0}}, {"max", {x1, y1, z1}}}},
          {"solids", subShapes(k.shape, TopAbs_SOLID).Extent()},
          {"thinEdges", thinEdges(k.shape)}};
}

namespace {
/// A plane by its normal or a line by its direction, for angles.
struct Dir {
  bool plane;
  gp_Dir v;
};

/// Degrees from 0 to 90 between two planes or two lines, or a plane and a line.
double angleBetween(const Dir& a, const Dir& b) {
  const double c = std::min(1.0, std::abs(a.v.Dot(b.v)));
  const double deg = std::acos(c) * 180.0 / M_PI;
  return a.plane == b.plane ? deg : 90.0 - deg;
}

std::string joinMissing(const std::vector<std::string>& m) {
  std::string list = m[0];
  for (std::size_t i = 1; i < m.size(); ++i) list += ", " + m[i];
  return list;
}

/// A thickness ray starts this far inside the face, so it can't hit the face it leaves.
constexpr double kThickStart = 1e-4;
}  // namespace

json Kernel::distance(const json& req) {
  const Kept& src = get(req["shape"]);
  const auto faces = subShapes(src.shape, TopAbs_FACE);
  const auto edges = subShapes(src.shape, TopAbs_EDGE);
  const Names edgeList = edgeNames(src.shape, src.faces);
  struct Picked {
    TopoDS_Shape shape;
    std::optional<Dir> dir;
  };
  auto pick = [&](const json& t) -> Picked {
    if (t.contains("point")) {
      const gp_Pnt p(t["point"][0].get<double>(), t["point"][1].get<double>(),
                     t["point"][2].get<double>());
      return {BRepBuilderAPI_MakeVertex(p).Vertex(), std::nullopt};
    }
    if (t.contains("face")) {
      const std::string n = t["face"];
      const auto r = resolveEdges(src.faces, {n});
      if (!r.missing.empty()) throw ServiceError("NOT_FOUND", "missing faces: " + n);
      const TopoDS_Face f = TopoDS::Face(faces(r.positions[0] + 1));
      BRepAdaptor_Surface s(f);
      if (s.GetType() == GeomAbs_Plane) return {f, Dir{true, s.Plane().Axis().Direction()}};
      return {f, std::nullopt};
    }
    const std::string n = t["edge"];
    const auto r = resolveEdges(edgeList, {n});
    if (!r.missing.empty()) throw ServiceError("NOT_FOUND", "missing edges: " + n);
    const TopoDS_Edge e = TopoDS::Edge(edges(r.positions[0] + 1));
    BRepAdaptor_Curve c(e);
    if (c.GetType() == GeomAbs_Line) return {e, Dir{false, c.Line().Direction()}};
    return {e, std::nullopt};
  };
  const Picked a = pick(req["a"]);
  const Picked b = pick(req["b"]);
  BRepExtrema_DistShapeShape d(a.shape, b.shape);
  if (!d.IsDone()) throw ServiceError("CONSTRUCTION_FAILED", "could not measure the distance");
  json out = {{"distance", d.Value()}};
  if (a.dir && b.dir) out["angle"] = angleBetween(*a.dir, *b.dir);
  return out;
}

json Kernel::thickness(const json& req) {
  const Kept& src = get(req["shape"]);
  const std::string n = req["face"];
  const auto r = resolveEdges(src.faces, {n});
  if (!r.missing.empty()) throw ServiceError("NOT_FOUND", "missing faces: " + joinMissing(r.missing));
  const TopoDS_Face face = TopoDS::Face(subShapes(src.shape, TopAbs_FACE)(r.positions[0] + 1));
  const gp_Pnt at(req["at"][0].get<double>(), req["at"][1].get<double>(),
                  req["at"][2].get<double>());
  GeomAPI_ProjectPointOnSurf proj(at, BRep_Tool::Surface(face));
  if (!proj.IsDone() || proj.NbPoints() == 0)
    throw ServiceError("BAD_REQUEST", "thickness.at is not on " + n);
  double u, v;
  proj.LowerDistanceParameters(u, v);
  gp_Pnt p;
  gp_Vec nv;
  BRepGProp_Face(face).Normal(u, v, p, nv);  // follows the face's orientation: out
  if (nv.Magnitude() < 1e-12) throw ServiceError("BAD_REQUEST", "no normal at thickness.at");
  const gp_Dir into = gp_Dir(nv.Reversed());
  const gp_Pnt start = at.Translated(gp_Vec(into) * kThickStart);
  IntCurvesFace_ShapeIntersector hit;
  hit.Load(src.shape, 1e-7);
  hit.Perform(gp_Lin(start, into), 0, 1e6);
  if (!hit.IsDone() || hit.NbPnt() == 0) return {{"thickness", nullptr}};
  int best = 1;
  for (int i = 2; i <= hit.NbPnt(); ++i)
    if (hit.WParameter(i) < hit.WParameter(best)) best = i;
  const gp_Pnt e = hit.Pnt(best);
  return {{"thickness", hit.WParameter(best) + kThickStart}, {"exit", {e.X(), e.Y(), e.Z()}}};
}

json Kernel::exportShape(const json& req) {
  const Kept& k = get(req["shape"]);
  if (req["format"] == "step") {
    TempFile file(".step");
    STEPControl_Writer writer;
    Interface_Static::SetCVal("write.step.schema", "AP214");
    if (writer.Transfer(k.shape, STEPControl_AsIs) != IFSelect_RetDone ||
        writer.Write(file.path.string().c_str()) != IFSelect_RetDone)
      throw ServiceError("INTERNAL", "STEP export failed");
    return {
        {"format", "step"}, {"mimeType", "model/step"}, {"data", bytes(readFile(file.path), "u8")}};
  }
  BRepMesh_IncrementalMesh mesh(k.shape, 0.05, Standard_False, 0.5, Standard_False);
  TempFile file(".stl");
  StlAPI_Writer writer;
  writer.ASCIIMode() = Standard_False;
  if (!writer.Write(k.shape, file.path.string().c_str()))
    throw ServiceError("INTERNAL", "STL export failed");
  return {{"format", "stl"}, {"mimeType", "model/stl"}, {"data", bytes(readFile(file.path), "u8")}};
}

json Kernel::release(const json& req) {
  int released = 0;
  for (const auto& id : req["shapes"]) released += shapes_.erase(id.get<std::string>()) ? 1 : 0;
  return {{"released", released}};
}

}  // namespace sparrow
