// Public API of the workspaces module. Other modules import only from this file (NFR-016).
export { WorkspaceService, findActiveMembership, listMembershipSummaries } from './service.js';
export { createWorkspaceRoutes } from './routes.js';
