export type ProjectMember = { userId: string; email: string; name: string; role: "owner" | "member"; joinedAt: string };
export type ProjectTaskStatus = "todo" | "doing" | "done";
export type ProjectTask = { id: string; title: string; description: string; status: ProjectTaskStatus; assigneeId?: string; dueDate?: string; createdBy: string; createdAt: string; updatedAt: string };
export type ProjectMessage = { id: string; authorId: string; authorName: string; text: string; createdAt: string };
export type ProjectMeeting = { id: string; title: string; provider: "jitsi" | "google-meet" | "zoom"; url: string; createdBy: string; createdAt: string };
export type TeamProject = { id: string; name: string; description: string; workspaceId?: string; ownerId: string; createdAt: string; updatedAt: string; members: ProjectMember[]; documentIds: string[]; tasks: ProjectTask[]; messages: ProjectMessage[]; meetings: ProjectMeeting[] };
