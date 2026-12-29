import { Flow } from "@/features/capsules/flow";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <Flow screen="contribute" id={(await params).id} />;
}
