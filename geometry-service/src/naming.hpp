#pragma once
// Generated names for faces and edges. Must give the same names as
// packages/geometry-wasm/src/naming.ts; docs/protocol.md has the rules.
#include <functional>
#include <optional>
#include <string>
#include <vector>

#include <BRepBuilderAPI_MakeShape.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopoDS_Shape.hxx>

namespace sparrow {

using Names = std::vector<std::string>;

/// Sub-shapes of one kind, in the order TopExp::MapShapes gives them (1-based).
TopTools_IndexedMapOfShape subShapes(const TopoDS_Shape& shape, TopAbs_ShapeEnum type);

struct NamedInput {
  const TopoDS_Shape& shape;
  const Names& faces;
};

/// Names an operation's result faces: untouched and modified faces keep their
/// input's name (first input wins), `extra` names the faces the op made, and
/// the rest become `fallback`. Shared names are split into #1, #2, ...
Names carryNames(BRepBuilderAPI_MakeShape& op, const TopoDS_Shape& result,
                 const std::vector<NamedInput>& inputs,
                 const std::function<void(const TopTools_IndexedMapOfShape& faces,
                                          std::vector<std::optional<std::string>>& out)>& extra,
                 const std::string& fallback);

/// Splits pieces that share a name into name#1, name#2, ordered by centre (x, y, z).
Names dedupe(const TopTools_IndexedMapOfShape& subs, bool faces, Names names);

/// One name per edge, in subShapes(shape, TopAbs_EDGE) order.
Names edgeNames(const TopoDS_Shape& shape, const Names& faces);

/// A name without its #n piece numbers.
std::string baseName(const std::string& name);

struct Resolved {
  std::vector<int> positions;  // 0-based
  std::vector<std::string> missing;
};
/// Exact name, or every piece of it once a later change split it.
Resolved resolveEdges(const Names& all, const std::vector<std::string>& wanted);

}  // namespace sparrow
