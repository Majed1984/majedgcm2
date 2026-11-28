import ProjectsDashboard from "./projects/ProjectsDashboard";

// Unified Portfolio Control Tower (retires duplicate ~450-line table implementation while keeping /projects/list intact)
export default function ProjectsList({ role }: { role?: string } = {}) {
  return <ProjectsDashboard role={role} />;
}
