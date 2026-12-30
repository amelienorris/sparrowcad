#include "naming.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <map>
#include <regex>
#include <set>

#include <BRepGProp.hxx>
#include <GProp_GProps.hxx>
#include <TopExp.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <TopTools_ListOfShape.hxx>

namespace sparrow {

TopTools_IndexedMapOfShape subShapes(const TopoDS_Shape& shape, TopAbs_ShapeEnum type) {
  TopTools_IndexedMapOfShape map;
  TopExp::MapShapes(shape, type, map);
  return map;
}

Names carryNames(BRepBuilderAPI_MakeShape& op, const TopoDS_Shape& result,
                 const std::vector<NamedInput>& inputs,
                 const std::function<void(const TopTools_IndexedMapOfShape&,
                                          std::vector<std::optional<std::string>>&)>& extra,
                 const std::string& fallback) {
  const auto faces = subShapes(result, TopAbs_FACE);
  std::vector<std::optional<std::string>> out(faces.Extent());
  for (const auto& input : inputs) {
    const auto inFaces = subShapes(input.shape, TopAbs_FACE);
    // Untouched faces first, then modified ones, as the WASM service does.
    for (int j = 1; j <= inFaces.Extent(); ++j) {
      const int pos = faces.FindIndex(inFaces(j));
      if (pos > 0 && !out[pos - 1] && j - 1 < static_cast<int>(input.faces.size()))
        out[pos - 1] = input.faces[j - 1];
    }
    for (int j = 1; j <= inFaces.Extent(); ++j) {
      for (const auto& m : op.Modified(inFaces(j))) {
        if (m.ShapeType() != TopAbs_FACE) continue;
        const int pos = faces.FindIndex(m);
        if (pos > 0 && !out[pos - 1] && j - 1 < static_cast<int>(input.faces.size()))
          out[pos - 1] = input.faces[j - 1];
      }
    }
  }
  extra(faces, out);
  Names names;
  names.reserve(out.size());
  for (auto& n : out) names.push_back(n ? *n : fallback);
  return dedupe(faces, true, std::move(names));
}

namespace {
double round4(double v) { return std::floor(v * 1e4 + 0.5) / 1e4; }
}  // namespace

Names dedupe(const TopTools_IndexedMapOfShape& subs, bool faces, Names names) {
  std::map<std::string, std::vector<int>> groups;
  std::vector<std::string> order;
  std::set<std::string> taken(names.begin(), names.end());
  for (int i = 0; i < static_cast<int>(names.size()); ++i) {
    auto& g = groups[names[i]];
    if (g.empty()) order.push_back(names[i]);
    g.push_back(i);
  }
  for (const auto& name : order) {
    const auto& idx = groups[name];
    if (idx.size() < 2) continue;
    struct Keyed {
      int i;
      std::array<double, 3> c;
    };
    std::vector<Keyed> keyed;
    for (int i : idx) {
      GProp_GProps props;
      if (faces)
        BRepGProp::SurfaceProperties(subs(i + 1), props);
      else
        BRepGProp::LinearProperties(subs(i + 1), props);
      const auto c = props.CentreOfMass();
      keyed.push_back({i, {round4(c.X()), round4(c.Y()), round4(c.Z())}});
    }
    std::stable_sort(keyed.begin(), keyed.end(), [](const Keyed& a, const Keyed& b) {
      if (a.c[0] != b.c[0]) return a.c[0] < b.c[0];
      if (a.c[1] != b.c[1]) return a.c[1] < b.c[1];
      return a.c[2] < b.c[2];
    });
    // Numbers another piece already has are passed over.
    int n = 0;
    for (const auto& k : keyed) {
      std::string piece;
      do piece = name + "#" + std::to_string(++n);
      while (!taken.insert(piece).second);
      names[k.i] = std::move(piece);
    }
  }
  return names;
}

Names edgeNames(const TopoDS_Shape& shape, const Names& faces) {
  const auto edges = subShapes(shape, TopAbs_EDGE);
  const auto faceMap = subShapes(shape, TopAbs_FACE);
  TopTools_IndexedDataMapOfShapeListOfShape anc;
  TopExp::MapShapesAndAncestors(shape, TopAbs_EDGE, TopAbs_FACE, anc);
  Names names;
  for (int e = 1; e <= edges.Extent(); ++e) {
    std::set<int> around;
    if (const auto* list = anc.Seek(edges(e)))
      for (const auto& f : *list) around.insert(faceMap.FindIndex(f));
    std::vector<std::string> n;
    for (int i : around)
      if (i > 0 && i - 1 < static_cast<int>(faces.size())) n.push_back(faces[i - 1]);
    std::sort(n.begin(), n.end());
    if (n.empty())
      names.push_back("free");
    else if (n.size() == 1)
      names.push_back(n[0] + "|seam");
    else {
      std::string joined = n[0];
      for (std::size_t i = 1; i < n.size(); ++i) joined += "|" + n[i];
      names.push_back(joined);
    }
  }
  return dedupe(edges, false, std::move(names));
}

namespace {
std::string baseName(const std::string& s) {
  static const std::regex piece("#\\d+");
  return std::regex_replace(s, piece, "");
}
}  // namespace

Resolved resolveEdges(const Names& all, const std::vector<std::string>& wanted) {
  std::set<int> positions;
  Resolved r;
  for (const auto& w : wanted) {
    auto exact = std::find(all.begin(), all.end(), w);
    if (exact != all.end()) {
      positions.insert(static_cast<int>(exact - all.begin()));
      continue;
    }
    const auto base = baseName(w);
    bool any = false;
    for (int i = 0; i < static_cast<int>(all.size()); ++i)
      if (baseName(all[i]) == base) positions.insert(i), any = true;
    if (!any) r.missing.push_back(w);
  }
  r.positions.assign(positions.begin(), positions.end());
  return r;
}

}  // namespace sparrow
