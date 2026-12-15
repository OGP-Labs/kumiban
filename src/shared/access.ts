// SPDX-License-Identifier: FSL-1.1-MIT
// Who can do what (SPEC §3). Pure functions: every route authorises with these, never with what the UI hides. The web
// app imports the same functions to decide what to offer, so a rule changed here changes both sides.
export type Role = "owner" | "admin" | "member" | "guest";
export const ROLES: readonly Role[] = ["owner", "admin", "member", "guest"];

export interface BoardAccess { visibility: "workspace" | "private"; memberIds: readonly string[] }
export interface Viewer { userId: string; role: Role }

// §3.2, the single access function for boards and everything on them
export function canSee(board: BoardAccess, user: Viewer): boolean {
  if (user.role === "guest") return board.memberIds.includes(user.userId);
  return board.visibility === "workspace" || board.memberIds.includes(user.userId);
}

// §3.3: an agent never sees more than its owner
export function agentSees(board: BoardAccess, owner: Viewer, boardScope: readonly string[] | null, boardId: string): boolean {
  return canSee(board, owner) && (!boardScope || boardScope.length === 0 || boardScope.includes(boardId));
}

// §3.1, one capability per row of the table
export type Capability =
  | "createBoard" | "editBoard" | "deleteBoard" | "shareBoard"
  | "editCards" | "answerDecisions" | "deleteComment"
  | "connectAgents" | "manageAgent" | "editMemory"
  | "inviteMembers" | "removeMember" | "changeRole" | "makeAdmin"
  | "transferOwnership" | "deleteWorkspace";

export interface CapContext {
  isBoardCreator?: boolean; // deleteBoard
  isAuthor?: boolean; // deleteComment: the caller wrote it
  isOwnAgent?: boolean; // manageAgent; editMemory: the entry or proposal came from the caller's own agent
  memoryScope?: "workspace" | "board"; // editMemory (board entries also need canSee on the board)
  targetRole?: Role; // removeMember, changeRole
  newRole?: Role; // inviteMembers, changeRole
}

// owners and admins: workspace settings, members, the audit log, imports and the other staff-only screens
export const isStaff = (r: Role) => r === "owner" || r === "admin";
const staff = isStaff;

export function can(role: Role, cap: Capability, ctx: CapContext = {}): boolean {
  switch (cap) {
    case "createBoard": case "editBoard": case "shareBoard": case "connectAgents":
      return role !== "guest";
    case "deleteBoard":
      return staff(role) || (role === "member" && !!ctx.isBoardCreator);
    case "editCards": case "answerDecisions":
      return true; // on boards they can see (canSee decides that)
    case "deleteComment":
      return staff(role) || !!ctx.isAuthor; // on boards they can see; restoring it too
    case "manageAgent":
      return staff(role) || (role === "member" && !!ctx.isOwnAgent);
    case "editMemory":
      // v1.3.0: workspace entries are the owner's and admins'; a board entry also its proposing agent's owner
      return staff(role) || (ctx.memoryScope === "board" && role === "member" && !!ctx.isOwnAgent);
    case "inviteMembers":
      // making someone Admin is the Owner's alone, so admins can't invite admins; nobody invites an owner
      if (ctx.newRole === "owner") return false;
      if (ctx.newRole === "admin") return role === "owner";
      return staff(role);
    case "removeMember":
      if (ctx.targetRole === "owner") return false; // the Owner is never removed; ownership is transferred
      if (role === "owner") return true;
      return role === "admin" && ctx.targetRole !== "admin";
    case "changeRole":
      if (ctx.targetRole === "owner" || ctx.newRole === "owner") return false; // use transferOwnership
      if (role === "owner") return true;
      return role === "admin" && ctx.targetRole !== "admin" && ctx.newRole !== "admin";
    case "makeAdmin": case "transferOwnership": case "deleteWorkspace":
      return role === "owner";
  }
}
