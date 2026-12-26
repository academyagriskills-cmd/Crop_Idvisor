/**
 * Interactive lesson content, built module by module from the source PDFs in
 * docs/. Content rule: every fact, question and recommendation comes from the
 * module's own PDF (named in `sourcePdf`); nothing is invented to fill gaps.
 *
 * Pedagogy model per lesson:
 *  1. Hook scenario — learner predicts/decides before being taught.
 *  2. Objectives — the PDF's own learning objectives.
 *  3. Explore — PDF content in small chunks, one factor/topic at a time,
 *     each with its guide questions and a tap-to-answer check.
 *  4. Interact — sorting / decision activities using only PDF content.
 *  5. Apply — field task and checklists taken from the PDF.
 *  6. Reflect — self-check against the objectives before the module quiz.
 */

export type InteractiveCheck = {
  id: string;
  prompt: string;
  options: readonly { id: string; label: string }[];
  correctOptionId: string;
  feedbackCorrect: string;
  feedbackIncorrect: string;
};

export type FactorExplorerTab = {
  id: string;
  title: string;
  /** Guide questions exactly as the source PDF asks them. */
  guideQuestions: readonly string[];
  /** Short teaching point stated in the PDF for this factor. */
  keyPoint: string;
  check: InteractiveCheck;
};

export type SortActivity = {
  id: string;
  title: string;
  instruction: string;
  categories: readonly { id: string; label: string }[];
  items: readonly { id: string; label: string; categoryId: string }[];
  feedback: string;
};

export type ChecklistGroup = {
  title: string;
  items: readonly string[];
};

export type InteractiveLesson = {
  moduleId: string;
  sourcePdf: string;
  sourceCode: string;
  title: string;
  duration: string;
  hook: {
    scenario: string;
    check: InteractiveCheck;
  };
  objectives: readonly string[];
  richPicture?: {
    definition: string;
    task: string;
    elements: readonly string[];
  };
  explorer: {
    title: string;
    intro: string;
    tabs: readonly FactorExplorerTab[];
  };
  sort: SortActivity;
  apply: {
    title: string;
    task: string;
    checklists: readonly { title: string; groups: readonly ChecklistGroup[] }[];
  };
  reflect: readonly string[];
};

export const interactiveLessonByModuleId: Record<string, InteractiveLesson> = {
  "vegetable-production-planning": {
    moduleId: "vegetable-production-planning",
    sourcePdf:
      "docs/REVISED_ECN-001. Importance of Planning in Vegetable Production_04032023.pdf",
    sourceCode: "ECN-001 · Crop Economics",
    title: "Importance of Planning in Vegetable Production",
    duration: "35 min interactive",
    hook: {
      scenario:
        "A farmer has found a field with good soil quality and a water source nearby, and wants to start planting vegetables right away. Before you advise, decide: is that enough to plan on?",
      check: {
        id: "hook-enough",
        prompt: "Is it enough to consider location, soil quality and water resources alone?",
        options: [
          { id: "yes", label: "Yes — good soil and water are the main success factors" },
          { id: "no", label: "No — other factors can still make the plan fail" },
        ],
        correctOptionId: "no",
        feedbackCorrect:
          "Correct. ECN-001 opens with exactly this question — and the whole lesson is the answer: climatic, edaphic, topographic, economic, biological and knowledge factors all shape success.",
        feedbackIncorrect:
          "ECN-001 opens with this question to challenge that idea: what if the area floods at a certain period, the field is hard to reach, or there is no market and no buyers?",
      },
    },
    objectives: [
      "Identify the success factors in vegetable production planning.",
      "Make a rich picture of the farmer's vegetable production in one area.",
    ],
    richPicture: {
      definition:
        "A rich picture is a drawing of a situation that illustrates the main elements and relationships that need to be considered in trying to intervene in order to create some improvement.",
      task: "Draw the rich picture for one farmer's vegetable production area. Place every element below on your drawing and show how they relate — before recommending any crop or practice.",
      elements: [
        "The field and its location",
        "Water source and irrigation",
        "Soil condition",
        "Roads and transport",
        "Market and buyers",
        "Neighbouring crops",
        "Pests and diseases history",
        "The farmer's knowledge and skills",
        "Family labour",
        "Finance and inputs access",
      ],
    },
    explorer: {
      title: "The six success factors",
      intro:
        "When planning in vegetable production, think and plan well. Open each factor, work through its guide questions from ECN-001, then answer the check.",
      tabs: [
        {
          id: "climatic",
          title: "Climatic factors",
          guideQuestions: [
            "Short days and long days — it affects flowering of fruit vegetables.",
            "Hottest and coldest month of the year — disease, insects, flowering and fruiting, adaptability of crops and varieties.",
            "Do you have a reliable source of water year round, or rainy season only?",
            "Which month of the year is flooding more likely to occur?",
            "Is your area typhoon prone, and which month of the year?",
          ],
          keyPoint:
            "Climate decides timing: day length affects flowering of fruit vegetables, and the hottest/coldest months affect disease, insects, flowering, fruiting and which crops and varieties adapt.",
          check: {
            id: "check-climatic",
            prompt: "A fruit vegetable is not flowering as expected. Which climatic check from ECN-001 applies first?",
            options: [
              { id: "daylength", label: "Short days and long days — day length affects flowering of fruit vegetables" },
              { id: "market", label: "Whether there is a nearby market" },
              { id: "soilcolor", label: "The colour of the soil" },
            ],
            correctOptionId: "daylength",
            feedbackCorrect: "Right — ECN-001 lists day length first under climatic factors because it affects flowering of fruit vegetables.",
            feedbackIncorrect: "That belongs to another factor. Under climatic factors, ECN-001 starts with short days and long days affecting flowering of fruit vegetables.",
          },
        },
        {
          id: "edaphic",
          title: "Edaphic (soil) factors",
          guideQuestions: [
            "What is the soil condition in your area?",
            "What is the color of the soil? Is it light or dark?",
            "What is the structure, texture and porosity of the soil?",
            "What about the pH of the soil and nutrient content?",
            "Is it poor or rich in organic matter?",
            "Is there soil life present in the soil?",
            "Do you have access for testing?",
          ],
          keyPoint:
            "Do not judge soil by colour alone: check structure, texture, porosity, pH, nutrient content, organic matter and soil life — and whether the farmer has access to soil testing.",
          check: {
            id: "check-edaphic",
            prompt: "Which set of checks belongs to edaphic factors in ECN-001?",
            options: [
              { id: "soil", label: "Soil colour, structure, texture, porosity, pH, organic matter, soil life" },
              { id: "access", label: "Distance from home, passable by car or foot, elevation" },
              { id: "skills", label: "Farmer literacy, training, smartphone ownership" },
            ],
            correctOptionId: "soil",
            feedbackCorrect: "Correct — those are the edaphic guide questions. The others are topographic and knowledge factors.",
            feedbackIncorrect: "Those are topographic and knowledge checks. Edaphic means the soil itself: colour, structure, texture, porosity, pH, nutrients, organic matter and soil life.",
          },
        },
        {
          id: "topographic",
          title: "Topographic factors",
          guideQuestions: [
            "Location of the farm is important. Is it far or near the home of farmers?",
            "Is the farm passable by car, motor or by foot?",
            "How do you transport the farm supply and harvested produce to the market?",
            "A gentle slope is good for vegetable production in terms of irrigation and drainage?",
            "What about the elevation? Can you check?",
          ],
          keyPoint:
            "A field you cannot reach is a field you cannot supply or harvest: check distance from home, access by car/motor/foot, transport of inputs and produce, slope for irrigation and drainage, and elevation.",
          check: {
            id: "check-topographic",
            prompt: "Why does ECN-001 ask whether the farm is passable by car, motor or foot?",
            options: [
              { id: "transport", label: "Because farm supplies must get in and harvested produce must get to market" },
              { id: "flowering", label: "Because access affects flowering of fruit vegetables" },
              { id: "ph", label: "Because access changes soil pH" },
            ],
            correctOptionId: "transport",
            feedbackCorrect: "Exactly — the next guide question is how you transport farm supply and harvested produce to the market.",
            feedbackIncorrect: "Access is about transport: how farm supplies arrive and how harvested produce reaches the market.",
          },
        },
        {
          id: "economic",
          title: "Economic factors",
          guideQuestions: [
            "Is there a nearby market?",
            "How do the prices and quantity of vegetable fluctuate along the seasons on the market?",
            "Are quality agro inputs available?",
            "Where can farmer access finance? How?",
            "Where can farmer access information?",
            "Does the farmer have land?",
            "Does the family of the farmer work on the farm?",
            "Does the farmer own materials and equipments?",
            "Can the farmer find material locally for vegetable production?",
          ],
          keyPoint:
            "Production without a buyer is a loss: check the nearby market, seasonal price and quantity fluctuation, quality inputs, finance, information, land, family labour, equipment and locally available materials.",
          check: {
            id: "check-economic",
            prompt: "Before planting, which economic question does ECN-001 ask about selling?",
            options: [
              { id: "buyers", label: "Is there a market for my vegetable produce? Who are my buyers?" },
              { id: "slope", label: "Is the slope gentle enough for drainage?" },
              { id: "outbreak", label: "When was the last pest outbreak?" },
            ],
            correctOptionId: "buyers",
            feedbackCorrect: "Right — market and buyers are core economic guide questions, together with seasonal price fluctuation.",
            feedbackIncorrect: "Slope is topographic and outbreak history is biological. Economically, ECN-001 asks: is there a market, and who are the buyers?",
          },
        },
        {
          id: "biological",
          title: "Biological factors",
          guideQuestions: [
            "Occurrence of pests and diseases — field history.",
            "Problems history.",
            "Last outbreak.",
            "Crops around and status of the crops.",
            "Biodiversity observed and ecosystem.",
          ],
          keyPoint:
            "The field remembers: check field and problem history, the last pest or disease outbreak, surrounding crops and their status, and the biodiversity and ecosystem observed.",
          check: {
            id: "check-biological",
            prompt: "A neighbouring field had a severe disease outbreak last season. Which factor does that belong to?",
            options: [
              { id: "biological", label: "Biological — last outbreak and crops around the field" },
              { id: "economic", label: "Economic — access to finance" },
              { id: "knowledge", label: "Knowledge — how the farmer learns" },
            ],
            correctOptionId: "biological",
            feedbackCorrect: "Correct — outbreak history and surrounding crops are the biological guide questions.",
            feedbackIncorrect: "That is biological: ECN-001 asks about field history, problem history, last outbreak and the crops around.",
          },
        },
        {
          id: "knowledge",
          title: "Knowledge factors",
          guideQuestions: [
            "Farmer skills and crop management knowledge.",
            "Is the farmer literate?",
            "Did he/she participate in training already?",
            "How long has he/she been farming and growing vegetables? Which ones?",
            "What techniques does he/she use?",
            "How does the farmer learn?",
            "Does the farmer have a smartphone, phone?",
          ],
          keyPoint:
            "Advice must fit the farmer: literacy, previous training, years growing vegetables and which ones, techniques used, how the farmer learns, and phone access all shape what plan will actually be followed.",
          check: {
            id: "check-knowledge",
            prompt: "Why ask how the farmer learns and whether they have a smartphone?",
            options: [
              { id: "fit", label: "So the plan and its follow-up match the farmer's skills and communication access" },
              { id: "soil", label: "To decide the soil texture" },
              { id: "price", label: "To predict market prices" },
            ],
            correctOptionId: "fit",
            feedbackCorrect: "Right — knowledge factors are about farmer skills and crop management knowledge, so the plan fits the person.",
            feedbackIncorrect: "Knowledge factors concern the farmer: skills, literacy, training, experience, techniques, learning style and phone access.",
          },
        },
      ],
    },
    sort: {
      id: "sort-factors",
      title: "Sort the planning checks",
      instruction:
        "Tap a check, then tap the success factor it belongs to. All checks come from ECN-001's guide questions.",
      categories: [
        { id: "climatic", label: "Climatic" },
        { id: "edaphic", label: "Edaphic" },
        { id: "topographic", label: "Topographic" },
        { id: "economic", label: "Economic" },
        { id: "biological", label: "Biological" },
        { id: "knowledge", label: "Knowledge" },
      ],
      items: [
        { id: "s1", label: "Which month is flooding more likely?", categoryId: "climatic" },
        { id: "s2", label: "Is the soil poor or rich in organic matter?", categoryId: "edaphic" },
        { id: "s3", label: "Is the farm passable by car, motor or foot?", categoryId: "topographic" },
        { id: "s4", label: "Where can the farmer access finance?", categoryId: "economic" },
        { id: "s5", label: "When was the last pest/disease outbreak?", categoryId: "biological" },
        { id: "s6", label: "Did the farmer participate in training already?", categoryId: "knowledge" },
        { id: "s7", label: "Hottest and coldest month of the year?", categoryId: "climatic" },
        { id: "s8", label: "Do you have access to soil testing?", categoryId: "edaphic" },
        { id: "s9", label: "How do prices fluctuate along the seasons?", categoryId: "economic" },
        { id: "s10", label: "What techniques does the farmer use?", categoryId: "knowledge" },
      ],
      feedback:
        "Every check you sorted is a guide question from ECN-001. In the field, run all six factors before choosing a crop, variety or layout.",
    },
    apply: {
      title: "Apply: plan a demo like ECN-001",
      task: "Use the demo-planning checklists from ECN-001 on a real field. Tick each item only when you have checked it with the farmer — geographical location and visibility, crop-management history of the field and surroundings, water source and irrigation system, soil (pH, texture, profile, colour), field characteristics (slope, sun exposition, wind, animals), crop and variety selection, and the plot design made with the farmer (land preparation, lay-out of raised beds, seedling or direct sowing, mulch, trellis, irrigation system).",
      checklists: [
        {
          title: "Small Commercial Field Checklist (ECN-001)",
          groups: [
            {
              title: "History of the field and practices of the farmer",
              items: [
                "Farmer information on the field — history of the field",
                "Discussions with the neighbours and other farmers in the area",
                "Potential of different crops (look around in the area, classify top crops, survey, price of crops)",
              ],
            },
            {
              title: "Location of the field",
              items: ["Close to a road", "Sign-board"],
            },
            {
              title: "Select crop and variety",
              items: [
                "Depending on farmer's choice, soil, irrigation source, season",
                "EWS S&M / EWSF / Partner",
              ],
            },
            {
              title: "Soil",
              items: ["pH — acid, neutral, basic", "Soil texture (loam, sandy, clay)", "Soil profile", "Soil color"],
            },
            {
              title: "Water resource",
              items: [
                "River, pond, well — enough, round year, 2 seasons, rainfed",
                "Quality of the water (clean, pH)",
              ],
            },
            {
              title: "Plot",
              items: ["Check the slope", "Direction of the sun", "Winds"],
            },
            {
              title: "Water irrigation system",
              items: ["Furrow, cans, drip irrigation"],
            },
          ],
        },
        {
          title: "Home Garden Checklist (ECN-001)",
          groups: [
            {
              title: "Visibility of the demo",
              items: ["Situation: demo next to a path/road", "Sign boards in place and visible"],
            },
            {
              title: "Field layout",
              items: [
                "Consider slope, light, wind and water drainage",
                "As per plan discussed with farmer, map and crops planner with farmer — vegetables preferred by the family",
              ],
            },
            {
              title: "Soil",
              items: [
                "Soil type and texture, pH",
                "Soil preparation: loose, fine. Raised beds well prepared, high — green manure or well-decomposed animal manure",
                "Soil moisture",
              ],
            },
            {
              title: "Water source",
              items: [
                "Availability: year, season(s), rainfed",
                "Type of irrigation: water cans, furrows, pipes, drip, reservoir",
                "Irrigation intervals: check the soil moisture",
                "Water pH",
              ],
            },
            {
              title: "Nursery & transplant",
              items: [
                "Nursery quality",
                "Seedling medium or substrate used",
                "Pre-germination for some crops",
                "Seedlings: healthy, uniform germination",
                "State of the transplanted seedlings",
                "Direct sowing: number of plants per hole",
              ],
            },
            {
              title: "Mulching, trellis, crop protection, harvest",
              items: [
                "Organic mulch thickness; types of organic mulches available in the area",
                "Trellis before transplanting for cucurbits and YLB, within two weeks after transplanting for solanaceous; material strong and high enough",
                "Crop protection: traps, sticking paper, hand picked, natural pesticides preparation (check date of preparation, storage, use)",
                "Harvest: time of harvest, maturity, post-harvest, grading",
                "Disposal of non-biodegradable materials: collect dangerous packaging in one container, no burning, triple rinsing + poking holes to avoid re-use; drip lines and plastic collected or buried in the spot",
                "Farmer records activities in his book at home; the home garden will have 6 to 8 crops at a time, depending on family consumption",
              ],
            },
          ],
        },
      ],
    },
    reflect: [
      "Can you name the six success factors without looking? (Climatic, edaphic, topographic, economic, biological, knowledge.)",
      "Does your rich picture show relationships between elements, not just a list?",
      "Which guide questions could you not answer for your area — and who can answer them?",
      "Resource named in ECN-001: SEVIA — Planning for Vegetable Production as a Business.",
    ],
  },
};
