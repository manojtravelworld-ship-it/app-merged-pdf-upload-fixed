import type { CinematicLesson } from "@/components/cinematic/CinematicLesson";

export const quadraticDemoLesson: CinematicLesson = {
  title: "Quadratic Equations",
  subject: "Mathematics",
  grade: "Class 10",
  language: "English + Malayalam",
  sourceLabel: "AI Guru cinematic demo · replace with textbook extraction",
  chapters: [
    {
      id: "hero",
      eyebrow: "Start with the idea",
      title: "Quadratic equations",
      subtitle: "A textbook concept becomes a visual story.",
      type: "hero",
      narration: "We will connect the equation, its structure, and the graph instead of memorising a definition.",
      malayalam: "നിർവചനം മാത്രം മനഃപാഠമാക്കാതെ സമവാക്യവും അതിന്റെ ഘടനയും ഗ്രാഫും തമ്മിലുള്ള ബന്ധം നമുക്ക് കാണാം."
    },
    {
      id: "equation",
      eyebrow: "The structure",
      title: "Every term has a job",
      subtitle: "Start with the standard form.",
      type: "equation",
      equation: "ax² + bx + c = 0",
      narration: "The squared term makes this different from a linear equation.",
      malayalam: "x² എന്ന പദമാണ് ഇതിനെ ഒരു രേഖീയ സമവാക്യത്തിൽ നിന്ന് വ്യത്യസ്തമാക്കുന്നത്."
    },
    {
      id: "graph",
      eyebrow: "Make it visible",
      title: "The equation becomes a curve",
      subtitle: "The parabola gives us a geometric view of the same mathematics.",
      type: "graph",
      narration: "The graph is not decoration. It is another representation of the same relationship.",
      malayalam: "ഗ്രാഫ് അലങ്കാരം മാത്രമല്ല. ഇതേ ഗണിതബന്ധത്തിന്റെ മറ്റൊരു ദൃശ്യരൂപമാണ്."
    },
    {
      id: "reasoning",
      eyebrow: "Understand",
      title: "Connect algebra to geometry",
      subtitle: "Roots on the equation correspond to x-intercepts on the graph.",
      type: "explanation",
      bullets: [
        "Equation → algebraic representation",
        "Graph → geometric representation",
        "Roots → points where the curve meets the x-axis"
      ],
      narration: "When these representations agree, the student is understanding the concept rather than memorising a procedure."
    },
    {
      id: "practice",
      eyebrow: "Interact",
      title: "Try changing the equation",
      subtitle: "The next step is an interactive graph or PhET-style exploration.",
      type: "practice",
      body: "Change a, b, or c and observe how the parabola and its roots change."
    }
  ]
};
