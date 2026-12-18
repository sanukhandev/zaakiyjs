import * as ts from "typescript";
import type {
  CompilerDiagnostic, CompileRequest, GeneratedAsset, IRDocument, IRNode, PropertyBinding, SourceSpan, StaticElement
} from "./index.js";
import type { Analysis } from "./analysis.js";
import { sourceSpan } from "./analysis.js";
import { rewriteKeyedItemRead } from "./keyed.js";

function runtimeImport(moduleName: string, names: readonly (readonly [string, string])[]): ts.ImportDeclaration {
  return ts.factory.createImportDeclaration(
    undefined,
    ts.factory.createImportClause(false, undefined, ts.factory.createNamedImports(
      names.map(([name, alias]) =>
        ts.factory.createImportSpecifier(false, ts.factory.createIdentifier(name), ts.factory.createIdentifier(alias)))
    )),
    ts.factory.createStringLiteral(moduleName)
  );
}

function isJsx(node: ts.Node): node is ts.JsxElement | ts.JsxSelfClosingElement {
  return ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node);
}

const jsLiteral = (value: string): string => JSON.stringify(value);

// The IR marks literal syntax pure, but not every pure expression is a
// primitive literal. Restrict this pass to complete literal tokens rather than
// evaluating expressions or making assumptions about global constructors.
const NON_NULL_PRIMITIVE_LITERAL = /^(?:"(?:[^"\\\r\n]|\\[\s\S])*"|'(?:[^'\\\r\n]|\\[\s\S])*'|true|false|-?(?:0|[1-9]\d*)(?:\.\d+)?)$/;

/**
 * Evaluate only bounded primitive syntax with no calls, reads, object coercion,
 * or user code execution. Emit a canonical token, including negative zero.
 * Kept at the TS parser boundary: public IR passes remain AST-independent.
 */
function foldPrimitive(source: string): string | undefined {
  if (source === "null" || NON_NULL_PRIMITIVE_LITERAL.test(source)) return source;
  if (source.length > 1024) return undefined;
  const file = ts.createSourceFile("__zaakiy_literal.ts", "const x = (" + source + ");",
    ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const statement = file.statements[0];
  if (file.statements.length !== 1 || !statement || !ts.isVariableStatement(statement) ||
      statement.declarationList.declarations.length !== 1 ||
      (file as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.length) return undefined;
  const expression = statement.declarationList.declarations[0]?.initializer;
  const unknown = Symbol("not-constant");
  type Value = string | number | boolean | null | typeof unknown;
  const evaluate = (node: ts.Expression, depth = 0): Value => {
    if (depth > 32) return unknown;
    if (ts.isParenthesizedExpression(node)) return evaluate(node.expression, depth + 1);
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isNumericLiteral(node)) {
      const value = Number(node.text);
      return Number.isFinite(value) ? value : unknown;
    }
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (node.kind === ts.SyntaxKind.NullKeyword) return null;
    if (ts.isPrefixUnaryExpression(node)) {
      const value = evaluate(node.operand, depth + 1);
      if (value === unknown) return unknown;
      if (node.operator === ts.SyntaxKind.ExclamationToken) return !value;
      if (typeof value !== "number") return unknown;
      if (node.operator === ts.SyntaxKind.PlusToken) return value;
      if (node.operator === ts.SyntaxKind.MinusToken) return -value;
      return unknown;
    }
    if (ts.isBinaryExpression(node)) {
      const left = evaluate(node.left, depth + 1);
      const right = evaluate(node.right, depth + 1);
      if (node.operatorToken.kind === ts.SyntaxKind.PlusToken &&
          typeof left === "string" && typeof right === "string") return left + right;
      if (typeof left !== "number" || typeof right !== "number") return unknown;
      let result: number;
      switch (node.operatorToken.kind) {
        case ts.SyntaxKind.PlusToken: result = left + right; break;
        case ts.SyntaxKind.MinusToken: result = left - right; break;
        case ts.SyntaxKind.AsteriskToken: result = left * right; break;
        case ts.SyntaxKind.SlashToken: result = left / right; break;
        default: return unknown;
      }
      return Number.isFinite(result) ? result : unknown;
    }
    return unknown;
  };
  if (!expression) return undefined;
  const value = evaluate(expression);
  if (value === unknown) return undefined;
  return Object.is(value, -0) ? "-0" : JSON.stringify(value);
}

/**
 * A keyed component may receive a stable zero-argument accessor to the
 * current item, not a one-time item snapshot. Only plain identifier/property
 * reads are accepted; arbitrary calls and block bodies are not auto-authorized.
 * The component can use computed(() => props.live().field) to subscribe.
 */
function isLazyItemGetter(source: string): boolean {
  const file = ts.createSourceFile("__zaakiy_getter.ts", "const x = (" + source + ");",
    ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const statement = file.statements[0];
  const init = statement && ts.isVariableStatement(statement)
    ? statement.declarationList.declarations[0]?.initializer : undefined;
  if (!init || (file as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.length) {
    return false;
  }
  const unwrap = (node: ts.Expression): ts.Expression =>
    ts.isParenthesizedExpression(node) ? unwrap(node.expression) : node;
  const arrow = unwrap(init);
  if (!ts.isArrowFunction(arrow) || arrow.parameters.length !== 0 || !ts.isExpression(arrow.body)) {
    return false;
  }
  let body = unwrap(arrow.body);
  while (ts.isPropertyAccessExpression(body)) body = body.expression;
  return ts.isIdentifier(body);
}


interface AbiAliases {
  readonly createElement: string;
  readonly createText: string;
  readonly setProperty: string;
  readonly setAttribute: string;
  readonly bindText: string;
  readonly bindProperty: string;
  readonly bindAttribute: string;
  readonly bindClass: string;
  readonly setStyle: string;
  readonly bindStyle: string;
  readonly bindMountedRef: string;
  readonly createOwnedNativeSlot: string;
  readonly mountOwnedSlot: string;
  readonly listen: string;
  readonly createRegion: string;
  readonly bindConditionalRegion: string;
  readonly bindKeyedRegion: string;
  readonly signal: string;
  readonly getOwner: string;
  readonly createOwner: string;
  readonly initializeOwnedComponent: string;
}

function allocateRuntimeAliases(source: ts.SourceFile): {
  readonly aliases: AbiAliases; readonly reserved: ReadonlySet<string>;
} {
  const reserved = new Set<string>();
  const scan = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) reserved.add(node.text);
    ts.forEachChild(node, scan);
  };
  scan(source);
  const free = (base: string): string => {
    let name = base;
    let suffix = 1;
    while (reserved.has(name)) name = base + "_" + suffix++;
    reserved.add(name);
    return name;
  };
  return {
    aliases: {
      createElement: free("__zCreateElement"),
      createText: free("__zCreateText"),
      setProperty: free("__zSetProperty"),
      setAttribute: free("__zSetAttribute"),
      bindText: free("__zBindText"),
      bindProperty: free("__zBindProperty"),
      bindAttribute: free("__zBindAttribute"),
      bindClass: free("__zBindClass"),
      setStyle: free("__zSetStyle"),
      bindStyle: free("__zBindStyle"),
      bindMountedRef: free("__zBindMountedRef"),
      createOwnedNativeSlot: free("__zCreateOwnedNativeSlot"),
      mountOwnedSlot: free("__zMountOwnedSlot"),
      listen: free("__zListen"),
      createRegion: free("__zCreateRegion"),
      bindConditionalRegion: free("__zBindConditionalRegion"),
      bindKeyedRegion: free("__zBindKeyedRegion"),
      signal: free("__zSignal"),
      getOwner: free("__zGetOwner"),
      createOwner: free("__zCreateOwner"),
      initializeOwnedComponent: free("__zInitializeOwnedComponent")
    },
    reserved
  };
}


export function loweringDiagnostics(document: IRDocument): CompilerDiagnostic[] {
  const errors: CompilerDiagnostic[] = [];
  const error = (code: string, message: string, span: SourceSpan): void => {
    errors.push({ code, severity: "error", message, span });
  };
  const visit = (node: IRNode, insideKeyed = false): void => {
    switch (node.kind) {
      case "StaticElement":
        node.children.forEach(child => visit(child, insideKeyed));
        break;
      case "ConditionalBlock":
        node.whenTrue.forEach(child => visit(child, insideKeyed));
        node.whenFalse.forEach(child => visit(child, insideKeyed));
        break;
      case "KeyedLoop":
        if (!node.itemParameter || !node.body.length) {
          error("ZC2202", "Keyed list requires a named item and a nonempty JSX template.", node.span);
        }
        node.body.forEach(child => visit(child, true));
        break;
      case "PropertyBinding":
        if (node.name === "ref" && node.expression.reactive) {
          error("ZC2211", "Native JSX ref callback must remain stable for the owner lifetime.", node.span);
        }
        // Property-specific style writes are validated by the DOM setStyle
        // allowlist, never by emitting the untrusted raw style attribute.
        break;
      case "EventBinding":
        if (node.expression.reactive) {
          error("ZC2205", "Reactive event handler replacement is not defined by DOM ABI v1.", node.span);
        }
        break;
      case "ComponentCall":
        node.children?.forEach(child => visit(child, insideKeyed));
        node.slots?.forEach(slot => slot.children.forEach(child => visit(child, insideKeyed)));
        node.props.forEach(prop => {
          if (prop.expression.reactive) {
            error("ZC2206", "Passing a signal value as a component prop would become stale. Pass the signal or introduce an agreed reactive prop contract.", prop.span);
          }
        });
        break;
      case "SlotOutlet":
        break;
      case "CompatFeature":
        error("ZC2207", "Compatibility feature transform is not implemented: " + node.feature, node.span);
        break;
      default:
        break;
    }
  };
  for (const node of document.nodes) {
    if (node.kind === "SlotOutlet") {
      error("ZC2502", "A slot outlet needs a native host element.", node.span);
    }
    if (node.kind === "ConditionalBlock" || node.kind === "KeyedLoop") {
      error(node.kind === "ConditionalBlock" ? "ZC2201" : "ZC2202",
        "Dynamic control flow requires a native host parent element in the current DOM ABI.",
        node.span);
    }
    visit(node);
  }
  return errors;
}

interface ItemContext { readonly parameter: string; readonly cell: string }

interface LiteralBinding {
  readonly name: string;
  readonly target: PropertyBinding["target"];
  readonly literal: string;
}

/** Native leaves eligible for construction specialization (not DOM cloning).
 * Only complete primitive literal tokens are accepted; no user expressions,
 * component boundary, event, signal, ref, or nested child is moved.
 */
function literalLeaf(node: StaticElement): readonly LiteralBinding[] | undefined {
  const bindings: LiteralBinding[] = [];
  for (const part of node.children) {
    if (part.kind === "StyleToken") continue;
    if (part.kind !== "PropertyBinding" || part.name === "ref" ||
        part.expression.reactive || part.expression.purity !== "pure") return undefined;
    const literal = part.expression.source.trim();
    if (literal !== "null" && !NON_NULL_PRIMITIVE_LITERAL.test(literal)) return undefined;
    bindings.push({ name: part.name, target: part.target, literal });
  }
  return bindings;
}

interface LeafFactory {
  readonly name: string;
  readonly arguments: readonly string[];
}


class Builder {
  private serial = 0;
  private readonly lines: string[] = [];
  private readonly spans: SourceSpan[] = [];
  private readonly names: Set<string>;
  private readonly leafFactories = new Map<StaticElement, LeafFactory>();
  private readonly owner: string;

  constructor(private readonly abi: AbiAliases, reserved: ReadonlySet<string>,
              private readonly rootSpan: SourceSpan, injectedOwner?: string,
              private readonly itemContexts: readonly ItemContext[] = []) {
    this.names = new Set(reserved);
    this.owner = injectedOwner ?? this.variable("owner");
  }

  private variable(prefix: string): string {
    let name: string;
    do { name = "__z_" + prefix + "_" + this.serial++; }
    while (this.names.has(name));
    this.names.add(name);
    return name;
  }
  private push(code: string, span: SourceSpan = this.rootSpan): void {
    this.lines.push(code);
    this.spans.push(span);
  }

  private resolveExpression(source: string, reactive: boolean): {
    readonly source: string; readonly reactive: boolean
  } {
    let output = source;
    let tracked = reactive;
    // Inner item parameters shadow outer ones. Rewrite inner-first so each
    // lexical binding resolves to its own stable owner-scoped signal cell.
    for (let i = this.itemContexts.length - 1; i >= 0; i--) {
      const context = this.itemContexts[i]!;
      const mapped = rewriteKeyedItemRead(output, context.parameter, context.cell);
      output = mapped.source;
      tracked = tracked || mapped.readsItem;
    }
    return { source: output, reactive: tracked };
  }

  private attribute(el: string, node: PropertyBinding): void {
    const resolved = this.resolveExpression(node.expression.source, node.expression.reactive);
    const expr = "(" + resolved.source + ")";
    if (node.name === "ref") {
      const reference = this.variable("ref");
      this.push("const " + reference + " = " + expr + ";", node.expression.span);
      this.push(this.abi.bindMountedRef + "(" + this.owner + ", " + el + ", " + reference + ");", node.span);
      return;
    }
    if (resolved.reactive) {
      if (node.target === "class" || node.target === "attribute") {
        const value = this.variable("reactive_attribute");
        const read = "() => { const " + value + " = " + expr +
          "; return " + value + " == null ? null : String(" + value + "); }";
        const binding = node.target === "class" ? this.abi.bindClass : this.abi.bindAttribute;
        const prefix = node.target === "class" ? "" : jsLiteral(node.name) + ", ";
        this.push(binding + "(" + this.owner + ", " + el + ", " + prefix + read + ");",
          node.expression.span);
        return;
      }
      if (node.target === "style") {
        const value = this.variable("style_value");
        this.push(this.abi.bindStyle + "(" + this.owner + ", " + el + ", " +
          jsLiteral(node.name) + ", () => { const " + value + " = " + expr +
          "; return " + value + " == null ? null : String(" + value + "); });",
          node.expression.span);
        return;
      }
      if (node.target !== "property") throw new Error("ZC2204: unsupported reactive target");
      this.push(this.abi.bindProperty + "(" + this.owner + ", " + el + ", " +
        jsLiteral(node.name) + ", () => " + expr + ");", node.expression.span);
      return;
    }
    // A literal needs no temporary or nullability check. Keep String() for
    // non-null attribute/style values: its binding may be shadowed or replaced
    // by application code, so compile-time coercion could change behavior.
    // All writes still go through the original validating runtime helpers.
    const literal = node.expression.purity === "pure"
      ? foldPrimitive(resolved.source.trim()) : undefined;
    if (literal !== undefined) {
      const setter = node.target === "property" ? this.abi.setProperty :
        node.target === "style" ? this.abi.setStyle : this.abi.setAttribute;
      const value = node.target === "property" || literal === "null"
        ? literal : "String(" + literal + ")";
      this.push(setter + "(" + el + ", " + jsLiteral(node.name) + ", " + value + ");",
        node.expression.span);
      return;
    }
    const val = this.variable("value");
    this.push("const " + val + " = " + expr + ";");
    if (node.target === "property") {
      this.push(this.abi.setProperty + "(" + el + ", " + jsLiteral(node.name) + ", " + val + ");");
    } else if (node.target === "style") {
      this.push(this.abi.setStyle + "(" + el + ", " + jsLiteral(node.name) + ", " +
        val + " == null ? null : String(" + val + "));");
    } else {
      this.push(this.abi.setAttribute + "(" + el + ", " + jsLiteral(node.name) + ", " +
        val + " == null ? null : String(" + val + "));");
    }
  }

  /**
   * Compact repeated *construction instructions*, never shared DOM instances.
   * Parameterized helpers stay inside the current JSX/branch factory so even a
   * locally shadowed String binding is read at the original construction site.
   * Group only identical ordered native tag/namespace and sink schemas.
   */
  private prepareLeafFactories(nodes: readonly IRNode[]): void {
    const groups = new Map<string, Array<{ node: StaticElement; bindings: readonly LiteralBinding[] }>>();
    const visit = (node: IRNode): void => {
      if (node.kind !== "StaticElement") return;
      const bindings = literalLeaf(node);
      if (bindings && bindings.length >= 2) {
        // Preserve null removal separately from non-null String coercion.
        const key = JSON.stringify([node.tag, node.namespace, bindings.map(binding =>
          [binding.name, binding.target, binding.literal === "null"])]);
        const group = groups.get(key) ?? [];
        group.push({ node, bindings });
        groups.set(key, group);
      } else node.children.forEach(visit);
    };
    nodes.forEach(visit);

    for (const group of groups.values()) {
      // Sparse shapes do not amortize a helper declaration/parameters.
      if (group.length < 8) continue;
      const first = group[0]!;
      const name = this.variable("static_leaf");
      const element = this.variable("static_el");
      const params = first.bindings.map((binding, index) =>
        group.every(item => item.bindings[index]!.literal === binding.literal)
          ? undefined : this.variable("static_arg"));
      const body = ["const " + element + " = " + this.abi.createElement + "(" +
        jsLiteral(first.node.tag) + ", " + jsLiteral(first.node.namespace) + ");"];
      for (let index = 0; index < first.bindings.length; index++) {
        const binding = first.bindings[index]!;
        const param = params[index] ?? binding.literal;
        const setter = binding.target === "property" ? this.abi.setProperty :
          binding.target === "style" ? this.abi.setStyle : this.abi.setAttribute;
        const value = binding.target === "property" || binding.literal === "null"
          ? param : "String(" + param + ")";
        body.push(setter + "(" + element + ", " + jsLiteral(binding.name) + ", " + value + ");");
      }
      this.push("const " + name + " = (" +
        params.filter(param => param !== undefined).join(", ") + ") => {\n" +
        body.join("\n") + "\nreturn " + element + ";\n};");
      for (const item of group) {
        this.leafFactories.set(item.node, {
          name,
          arguments: item.bindings.flatMap((binding, index) => params[index] === undefined ? [] : [binding.literal])
        });
      }
    }
  }

  // Native DocumentFragment is consumed exactly once by the existing DOM
  // region ABI, which owns the stable start/end anchors and per-branch owners.
  private fragment(nodes: readonly IRNode[]): string {
    const fragment = this.variable("fragment");
    this.push("const " + fragment + " = document.createDocumentFragment();");
    for (const node of nodes) this.child(node, fragment);
    return fragment;
  }

  /** Produce an owner-scoped multi-root branch factory. */
  private branch(nodes: readonly IRNode[], childOwner: string): string {
    const scoped = new Builder(this.abi, this.names, this.rootSpan, childOwner, this.itemContexts);
    scoped.prepareLeafFactories(nodes);
    const direct = nodes.length === 1 ? nodes[0] : undefined;
    const root = direct && direct.kind !== "ConditionalBlock" && direct.kind !== "KeyedLoop"
      ? scoped.child(direct)
      : scoped.fragment(nodes);
    return "{\n" + scoped.lines.join("\n") + "\nreturn " +
      (root ?? (this.abi.createText + '("")')) + ";\n}";
  }

  private child(node: IRNode, parent?: string): string | undefined {
    let name: string | undefined;
    switch (node.kind) {
      case "StaticElement": {
        name = this.variable("el");
        const factory = this.leafFactories.get(node);
        if (factory) {
          this.push("const " + name + " = " + factory.name + "(" +
            factory.arguments.join(", ") + ");", node.span);
          break;
        }
        this.push("const " + name + " = " + this.abi.createElement + "(" +
          jsLiteral(node.tag) + ", " + jsLiteral(node.namespace) + ");");
        for (const part of node.children) {
          if (part.kind === "PropertyBinding") this.attribute(name, part);
          else if (part.kind === "EventBinding") {
            const handler = this.variable("handler");
            const handlerExpression = this.resolveExpression(part.expression.source, false);
            this.push("const " + handler + " = (" + handlerExpression.source + ") as EventListener;");
            this.push(this.abi.listen + "(" + this.owner + ", " + name + ", " +
              jsLiteral(part.name) + ", " + handler + ");");
          } else if (part.kind !== "StyleToken" && part.kind !== "CompatFeature") {
            this.child(part, name);
          }
        }
        break;
      }
      case "StaticText":
        name = this.variable("text");
        this.push("const " + name + " = " + this.abi.createText + "(" + jsLiteral(node.text) + ");");
        break;
      case "DynamicText": {
        name = this.variable("text");
        const resolved = this.resolveExpression(node.expression.source, node.expression.reactive);
        if (resolved.reactive) {
          this.push("const " + name + " = " + this.abi.createText + "(\"\");");
          this.push(this.abi.bindText + "(" + this.owner + ", " + name + ", () => (" +
            resolved.source + "));", node.expression.span);
        } else {
          const literal = node.expression.purity === "pure"
            ? foldPrimitive(resolved.source.trim()) : undefined;
          if (literal !== undefined) {
            const value = literal === "null" || literal === "true" || literal === "false"
              ? '""' : "String(" + literal + ")";
            this.push("const " + name + " = " + this.abi.createText + "(" + value + ");", node.expression.span);
          } else {
            const value = this.variable("value");
            this.push("const " + value + " = (" + resolved.source + ");");
            this.push("const " + name + " = " + this.abi.createText + "(" + value +
              " == null || typeof " + value + " === \"boolean\" ? \"\" : String(" + value + "));");
          }
        }
        break;
      }
      case "ComponentCall": {
        const scope = this.variable("scope");
        name = this.variable("component");
        const props = node.props.map(prop => {
          const mapped = this.resolveExpression(prop.expression.source, prop.expression.reactive);
          if (this.itemContexts.length && mapped.reactive &&
              !isLazyItemGetter(prop.expression.source)) {
            throw new Error("ZC2206: keyed component item props must be stable zero-argument accessors (e.g. live={() => item}); the component must track the getter with computed.");
          }
          return jsLiteral(prop.name) + ": (" + mapped.source + ")";
        }).join(", ");
        let compiledProps = props;
        if (node.children?.length) {
          const slot = this.variable("slot");
          const slotOwner = this.variable("slot_owner");
          this.push("const " + slot + " = " + this.abi.createOwnedNativeSlot + "(" +
            this.owner + ", (" + slotOwner + ") => " + this.branch(node.children, slotOwner) + ");",
            node.span);
          compiledProps += (compiledProps ? ", " : "") + '"children": ' + slot;
        }
        for (const named of node.slots ?? []) {
          const slot = this.variable("named_slot");
          const slotOwner = this.variable("named_slot_owner");
          this.push("const " + slot + " = " + this.abi.createOwnedNativeSlot + "(" +
            this.owner + ", (" + slotOwner + ") => " + this.branch(named.children, slotOwner) + ");",
            node.span);
          compiledProps += (compiledProps ? ", " : "") + jsLiteral(named.name) + ": " + slot;
        }
        this.push("const " + scope + " = " + this.abi.createOwner + "(" + this.owner + ");");
        this.push("const " + name + " = " + this.abi.initializeOwnedComponent + "(" + scope + ", () => " +
          node.component + "({" + compiledProps + "}));");
        break;
      }
      case "SlotOutlet":
        if (!parent) throw new Error("ZC2502: slot outlet requires a native host element");
        this.push(this.abi.mountOwnedSlot + "(props[" + jsLiteral(node.name) + "], " + parent + ");", node.span);
        return undefined;
      case "ConditionalBlock": {
        const literal = node.condition.source.trim();
        if (literal === "true" || literal === "false") {
          const branch = literal === "true" ? node.whenTrue : node.whenFalse;
          for (const branchNode of branch) this.child(branchNode, parent);
          return undefined;
        }
        if (!parent) throw new Error("ZC2201: dynamic conditional requires a host parent element");
        const region = this.variable("region");
        const trueOwner = this.variable("true_owner");
        const falseOwner = this.variable("false_owner");
        this.push("const " + region + " = " + this.abi.createRegion + "(" + parent + ");", node.span);
        const trueFactory = "(" + trueOwner + ") => " + this.branch(node.whenTrue, trueOwner);
        const falseFactory = node.whenFalse.length
          ? ", (" + falseOwner + ") => " + this.branch(node.whenFalse, falseOwner) : "";
        const predicate = this.resolveExpression(node.condition.source, node.condition.reactive);
        this.push(this.abi.bindConditionalRegion + "(" + this.owner + ", " + region +
          ", () => Boolean(" + predicate.source + "), " + trueFactory + falseFactory + ");", node.span);
        return undefined;
      }
      case "KeyedLoop": {
        if (!parent || !node.itemParameter || !node.body.length) {
          throw new Error("ZC2202: invalid keyed list host or item template");
        }
        const region = this.variable("keyed_region");
        const childOwner = this.variable("item_owner");
        const itemCell = this.variable("item_cell");
        const nextItem = this.variable("next_item");
        const scoped = new Builder(this.abi, this.names, this.rootSpan, childOwner, [
          ...this.itemContexts, { parameter: node.itemParameter, cell: itemCell }
        ]);
        scoped.prepareLeafFactories(node.body);
        const direct = node.body.length === 1 ? node.body[0] : undefined;
        const root = direct && direct.kind !== "ConditionalBlock" && direct.kind !== "KeyedLoop"
          ? scoped.child(direct)
          : scoped.fragment(node.body);
        if (!root) throw new Error("ZC2202: keyed item requires DOM nodes or a JSX fragment");
        const readSource = this.resolveExpression(node.collection.source, node.collection.reactive);
        const keySource = this.resolveExpression(node.key.source, node.key.reactive);
        const read = "() => (" + readSource.source + ")";
        const key = "(" + node.itemParameter + ") => (" + keySource.source + ")";
        const factory = "(" + node.itemParameter + ", " + childOwner + ") => {\n" +
          "const " + itemCell + " = " + this.abi.signal + "(" + node.itemParameter + ");\n" +
          scoped.lines.join("\n") + "\nreturn { node: " + root + ", update: (" +
          nextItem + ") => { " + itemCell + ".value = " + nextItem + "; } };\n}";
        this.push("const " + region + " = " + this.abi.createRegion + "(" + parent + ");", node.span);
        this.push(this.abi.bindKeyedRegion + "(" + this.owner + ", " + region + ", " +
          read + ", " + key + ", " + factory + ");", node.span);
        return undefined;
      }
      case "PropertyBinding":
      case "EventBinding":
      case "StyleToken":
      case "CompatFeature":
        return undefined;
    }
    if (name && parent) this.push(parent + ".appendChild(" + name + ");");
    return name;
  }

  public build(node: IRNode): { readonly code: string; readonly spans: readonly SourceSpan[] } {
    this.push("const " + this.owner + " = " + this.abi.getOwner + "();");
    this.push("if (" + this.owner + " == null) throw new Error(\"ZC runtime: JSX must execute inside an owner.\");");
    this.prepareLeafFactories([node]);
    const root = this.child(node);
    this.push("return " + (root ?? (this.abi.createText + '("")')) + ";");
    return { code: "(() => {\n" + this.lines.join("\n") + "\n})()", spans: this.spans };
  }
}

function toExpression(generated: { readonly code: string; readonly spans: readonly SourceSpan[] },
                      original: ts.Node, source: ts.SourceFile,
                      context: ts.TransformationContext,
                      runtimeAliases: ReadonlySet<string>, usedAliases: Set<string>): ts.Expression {
  const holder = ts.createSourceFile("__zaakiy_emit.ts", "const __zaakiy_result = " + generated.code + ";",
    ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const statement = holder.statements[0];
  if (!statement || !ts.isVariableStatement(statement)) {
    throw new Error("Compiler internal error: failed to parse generated expression.");
  }
  const declaration = statement.declarationList.declarations[0];
  if (!declaration?.initializer || ((holder as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.length ?? 0) > 0) {
    throw new Error("Compiler internal error: generated TypeScript expression is invalid.");
  }
  // Deep-clone as synthetic nodes: parsed nodes carry offsets into a different file.
  // Reusing those positions makes TS's printer splice incorrect original TSX text.
  // visitEachChild skips token visitors unless explicit, and visitNodes retains
  // a NodeArray's original range (even an empty parameter list). Reset both.
  const clone = (node: ts.Node): ts.Node => {
    // Runtime aliases were allocated against every source identifier, so an
    // identifier match in the generated expression is a compiler-owned use.
    // Collect them during the existing deep clone, including nested factories,
    // rather than predicting required helpers from IR node kinds.
    if (ts.isIdentifier(node) && runtimeAliases.has(node.text)) usedAliases.add(node.text);
    // Copy the TS AST data into a synthetic node without relying on private clone APIs.
    const copy: ts.Node = { ...node };
    ts.setTextRange(copy, { pos: -1, end: -1 });
    ts.forEachChild(copy, () => undefined, nodes => {
      // This is the disposable scratch AST's array, never the user's AST.
      ts.setTextRange(nodes, { pos: -1, end: -1 });
      return undefined;
    });
    return ts.visitEachChild(copy, clone, context, undefined, clone)!;
  };
  const output = ts.visitNode(declaration.initializer, clone) as ts.Expression;
  // Attach source ranges to individual generated statements, not just the
  // enclosing JSX expression. A user breakpoint on a reactive binding must
  // lead back to the original TSX binding, not an unmapped synthetic block.
  const callee = ts.isCallExpression(output) && ts.isParenthesizedExpression(output.expression)
    ? output.expression.expression : undefined;
  if (!callee || !ts.isArrowFunction(callee) || !ts.isBlock(callee.body) ||
      callee.body.statements.length !== generated.spans.length) {
    throw new Error("Compiler internal error: generated statement/source mapping mismatch.");
  }
  callee.body.statements.forEach((statement, index) => {
    const span = generated.spans[index];
    if (span) ts.setSourceMapRange(statement, {
      pos: span.start.offset, end: span.end.offset
    });
  });
  ts.setSourceMapRange(output, { pos: original.getStart(source), end: original.getEnd() });
  return output;
}

export function emitJavaScript(request: CompileRequest, analysis: Analysis,
                               optimized: IRDocument): GeneratedAsset {
  const roots = new Map<number, IRNode>();
  let index = 0;
  for (const start of analysis.roots.keys()) {
    const node = optimized.nodes[index++];
    if (node) roots.set(start, node);
  }

  const { aliases, reserved } = allocateRuntimeAliases(analysis.sourceFile);
  const transformer: ts.TransformerFactory<ts.SourceFile> = context => file => {
    const runtimeAliases = new Set(Object.values(aliases));
    const usedAliases = new Set<string>();
    const visit = (node: ts.Node): ts.Node => {
      if (isJsx(node)) {
        const ir = roots.get(node.getStart(analysis.sourceFile));
        if (ir) {
          return toExpression(new Builder(aliases, reserved, ir.span).build(ir), node,
            analysis.sourceFile, context, runtimeAliases, usedAliases);
        }
      }
      return ts.visitEachChild(node, visit, context);
    };
    const visited = ts.visitEachChild(file, visit, context);
    if (usedAliases.size === 0) return visited;
    // Keep the public ABI and stable module/import ordering intact. Only the
    // actual helper references emitted after optimization become dependencies.
    const runtimeModules = [
      ["@zaakiyjs/dom/compiler", [
        "createElement", "createText", "setProperty", "setAttribute",
        "bindText", "bindProperty", "bindAttribute", "bindClass",
        "listen", "createRegion", "bindConditionalRegion", "bindKeyedRegion",
        "setStyle", "bindStyle", "bindMountedRef", "createOwnedNativeSlot", "mountOwnedSlot"
      ]],
      ["@zaakiyjs/core", ["getOwner", "createOwner", "initializeOwnedComponent"]],
      ["@zaakiyjs/signals", ["signal"]]
    ] as const satisfies readonly (readonly [string, readonly (keyof AbiAliases)[]])[];
    const imports = runtimeModules.flatMap(([moduleName, helpers]) => {
      const names = helpers
        .filter(helper => usedAliases.has(aliases[helper]))
        .map(helper => [helper, aliases[helper]] as const);
      return names.length ? [runtimeImport(moduleName, names)] : [];
    });
    const statements = [...visited.statements];
    let afterDependencies = 0;
    for (let index = 0; index < statements.length; index++) {
      const item = statements[index];
      if (item && (ts.isImportDeclaration(item) || ts.isImportEqualsDeclaration(item) ||
          (ts.isExportDeclaration(item) && item.moduleSpecifier))) afterDependencies = index + 1;
    }
    return ts.factory.updateSourceFile(visited, [
      ...statements.slice(0, afterDependencies), ...imports,
      ...statements.slice(afterDependencies)
    ]);
  };

  const fileName = analysis.sourceFile.fileName;
  const result = ts.transpileModule(request.source, {
    fileName,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      // No JSX is allowed to survive the transform; this emits .js rather than .jsx assets.
      jsx: ts.JsxEmit.ReactJSX,
      sourceMap: true,
      inlineSources: true,
      newLine: ts.NewLineKind.LineFeed,
      removeComments: false
    },
    transformers: { before: [transformer] }
  });
  const outputName = fileName.replace(/\.tsx?$/i, ".js");
  return {
    fileName: outputName,
    code: result.outputText,
    map: result.sourceMapText
  };
}

export function diagnosticCompilerOptions(): ts.CompilerOptions {
  return {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    // Type-check against the JSX namespace from jsx-runtime; emission still uses preserve + our transformer.
    jsx: ts.JsxEmit.ReactJSX, jsxImportSource: "@zaakiyjs/core",
    strict: true, skipLibCheck: true, noEmit: true, types: []
  };
}

export function typeDiagnostics(
  request: CompileRequest, analysis: Analysis, sharedProgram?: ts.Program
): CompilerDiagnostic[] {
  const options = diagnosticCompilerOptions();
  if (sharedProgram) {
    const file = sharedProgram.getSourceFile(request.fileName);
    if (!file) throw new Error("Compiler diagnostics session lost the current TSX source");
    return diagnosticsForProgram(request, analysis, sharedProgram, file);
  }
  const host = ts.createCompilerHost(options);
  const originalRead = host.readFile.bind(host);
  const originalGet = host.getSourceFile.bind(host);
  const targetName = ts.sys.resolvePath(request.fileName);
  host.readFile = path => ts.sys.resolvePath(path) === targetName ? request.source : originalRead(path);
  host.getSourceFile = (path, language, onError, shouldCreate) =>
    ts.sys.resolvePath(path) === targetName ?
      ts.createSourceFile(path, request.source, language, true, ts.ScriptKind.TSX) :
      originalGet(path, language, onError, shouldCreate);
  const program = ts.createProgram([request.fileName], options, host);
  return diagnosticsForProgram(request, analysis, program);
}

function diagnosticsForProgram(
  request: CompileRequest, analysis: Analysis, program: ts.Program,
  currentFile?: ts.SourceFile
): CompilerDiagnostic[] {
  const targetName = ts.sys.resolvePath(request.fileName);
  // A project session reports diagnostics for only the current source. The
  // standalone path retains its original complete-program diagnostic policy.
  const errors: CompilerDiagnostic[] = ts.getPreEmitDiagnostics(program, currentFile)
    .filter(d => d.file && ts.sys.resolvePath(d.file.fileName) === targetName)
    .map(d => {
      const start = d.start ?? 0;
      return {
        code: "ZCTS" + d.code,
        severity: d.category === ts.DiagnosticCategory.Error ? "error" as const : "warning" as const,
        message: ts.flattenDiagnosticMessageText(d.messageText, "\n"),
        span: sourceSpan(analysis.sourceFile, start, start + (d.length ?? 0))
      };
    });

  const file = program.getSourceFile(request.fileName);
  if (!file) return errors;
  const checker = program.getTypeChecker();
  const textual = ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike |
    ts.TypeFlags.BigIntLike | ts.TypeFlags.Null | ts.TypeFlags.Undefined |
    ts.TypeFlags.VoidLike | ts.TypeFlags.Never;
  const canRenderText = (type: ts.Type): boolean => {
    if (type.isUnion()) return type.types.every(canRenderText);
    if (type.flags & textual) return true;
    if (type.flags & ts.TypeFlags.TypeParameter) {
      const constraint = checker.getBaseConstraintOfType(type);
      return constraint ? canRenderText(constraint) : false;
    }
    return false;
  };
  const hasMarkup = (node: ts.Node): boolean => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) return true;
    return ts.forEachChild(node, child => hasMarkup(child) || undefined) ?? false;
  };
  const visit = (node: ts.Node): void => {
    const isSlotOutlet = request.componentSlots && ts.isJsxExpression(node) &&
      node.expression && ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "props" && node.expression.name.text === "children";
    if (ts.isJsxExpression(node) && node.expression &&
        (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent)) &&
        !isSlotOutlet && !hasMarkup(node.expression)) {
      const type = checker.getTypeAtLocation(node.expression);
      if (!canRenderText(type)) {
        errors.push({
          code: "ZC2110", severity: "error",
          message: "JSX dynamic text must resolve to string, number, bigint, boolean, null or undefined. Use explicit supported DOM nodes instead of coercing arrays, objects or ViewNodes.",
          span: sourceSpan(analysis.sourceFile,
            node.expression.getStart(file), node.expression.getEnd())
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return errors;
}
