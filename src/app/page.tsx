import { Flow } from "@/features/capsules/flow";
import { getMockProgress } from "@/server/mock-progress";

export default async function Home() {
  const sample = await getMockProgress();
  return <Flow screen="home" sample={sample?.title} />;
}
