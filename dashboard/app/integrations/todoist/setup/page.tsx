import { redirect } from 'next/navigation';

/** The old Todoist setup page: the project picker now opens in the row on /integrations. */
export default async function TodoistSetupPage() {
  redirect('/integrations?pick=todoist');
}
