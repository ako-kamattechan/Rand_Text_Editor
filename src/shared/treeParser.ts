import type { BucketSpan, TreeCache, TreeNode } from "../core/types";

interface ParsedLine {
  index: number;
  text: string;
  indent: number;
  isBranch: boolean;
  title: string;
  nearestAncestorBranch: TreeNode | null;
}

interface StackLine {
  indent: number;
  isBranch: boolean;
  nearestAncestorBranch: TreeNode | null;
  node: TreeNode | null;
}

function normalizeIndent(line: string): number {
  let indent = 0;
  for (const char of line) {
    if (char === " ") {
      indent += 1;
    } else if (char === "\t") {
      indent += 4;
    } else {
      break;
    }
  }
  return indent;
}

function isBranchLine(line: string): boolean {
  const trimmed = line.trimStart();
  return trimmed.startsWith(">");
}

function branchTitle(line: string): string {
  const trimmed = line.trimStart();
  if (!trimmed.startsWith(">")) {
    return "";
  }
  return trimmed.slice(1).trim() || "(empty branch)";
}

function stableId(index: number, text: string, indent: number): string {
  const input = `${index}|${text}|${indent}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash +=
      (hash << 1) +
      (hash << 4) +
      (hash << 7) +
      (hash << 8) +
      (hash << 24);
  }
  return `n${(hash >>> 0).toString(16)}`;
}

function addSpan(target: BucketSpan[], lineIndex: number): void {
  const last = target[target.length - 1];
  if (last && last.lineEnd + 1 === lineIndex) {
    last.lineEnd = lineIndex;
    return;
  }
  target.push({ lineStart: lineIndex, lineEnd: lineIndex });
}

export function parseTree(text: string): TreeCache {
  const lines = text.split(/\r?\n/);
  const parsed: ParsedLine[] = [];
  const stack: StackLine[] = [];
  const branchStack: TreeNode[] = [];
  const nodes: TreeNode[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const indent = normalizeIndent(line);
    const branch = isBranchLine(line);

    while (stack.length > 0 && (stack[stack.length - 1]?.indent ?? 0) >= indent) {
      stack.pop();
    }

    const scope = stack.length > 0 ? stack[stack.length - 1] : null;

    if (branch) {
      while (branchStack.length > 0 && (branchStack[branchStack.length - 1]?.indent ?? 0) >= indent) {
        branchStack.pop();
      }

      const node: TreeNode = {
        id: stableId(i, line, indent),
        title: branchTitle(line),
        indent,
        lineStart: i,
        children: [],
        bucket: []
      };

      const parent = branchStack.length > 0 ? branchStack[branchStack.length - 1] : null;
      if (parent) {
        parent.children.push(node);
      } else {
        nodes.push(node);
      }

      branchStack.push(node);
      parsed.push({
        index: i,
        text: line,
        indent,
        isBranch: true,
        title: node.title,
        nearestAncestorBranch: node
      });

      stack.push({
        indent,
        isBranch: true,
        nearestAncestorBranch: node,
        node
      });

      continue;
    }

    const ancestorBranch = scope?.isBranch
      ? scope.nearestAncestorBranch
      : scope?.nearestAncestorBranch ?? null;

    parsed.push({
      index: i,
      text: line,
      indent,
      isBranch: false,
      title: "",
      nearestAncestorBranch: ancestorBranch
    });

    stack.push({
      indent,
      isBranch: false,
      nearestAncestorBranch: ancestorBranch,
      node: null
    });
  }

  const misc: BucketSpan[] = [];
  for (const line of parsed) {
    if (line.isBranch) {
      continue;
    }

    if (line.nearestAncestorBranch) {
      addSpan(line.nearestAncestorBranch.bucket, line.index);
    } else {
      addSpan(misc, line.index);
    }
  }

  return { nodes, misc };
}

export function serializeTree(text: string): string {
  return JSON.stringify(parseTree(text));
}
