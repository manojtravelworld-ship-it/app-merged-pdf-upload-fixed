import CinematicLesson from "@/components/cinematic/CinematicLesson";
import { quadraticDemoLesson } from "@/lib/cinematic-storyboard";

export default function CinematicDemoPage() {
  return <CinematicLesson lesson={quadraticDemoLesson} />;
}
