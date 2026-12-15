import { PLAYER_RATING_OVERRIDES, applyAuctionSkills, computeRatings, computeEMV, classifyDemand, seededRandom, createEmptySeasonStats, mapDraftScoreToBaseOVR, computeSecondaryAdjustment, computePotentialCeiling, clamp, deriveScoutAssessment, getInitialContractFranchiseId, getInitialContractPrice, normalizePlayerIdentity } from "@ifm/simulation-core";
import type { Franchise, Player, PlayerRatings, PlayerRawStats, PlayerRole, BattingStyle, BowlingStyle, BoardMandate } from "@ifm/types";
import { nanoid } from "nanoid";
import rawFilteredPlayers from "./filtered_players.json";

export const FRANCHISE_DEFS: Array<{
  id: string;
  name: string;
  shortName: string;
  city: string;
  primaryColor: string;
  secondaryColor: string;
  fanExpectation: Franchise["fanExpectation"];
  fanVoices?: string[];
  difficulty: Franchise["difficulty"];
  mandates: BoardMandate[];
}> = [
  {
    id: "blr-royals",
    name: "Royal Challengers Bengaluru",
    shortName: "RCB",
    city: "Bengaluru",
    primaryColor: "#C8102E",
    secondaryColor: "#000000",
    fanExpectation: "Very High",
    fanVoices: [
      "Eighteen years of Ee Sala Cup Namde jokes, then two trophies back to back. I still flinch when we lose a wicket early, coach.",
      "Kohli finished the final on 75 not out and Rajat keeps the dressing room calm. Chinnaswamy still eats bowlers alive though, so sort out the death overs.",
      "We have ₹14 crore, five slots and one overseas spot in Goa, so skip the big bids. Get cover for Tim David and an Indian left-arm spinner who can survive Chinnaswamy.",
    ],
    difficulty: "Hard",
    mandates: [
      { objective: "WinTrophy", weight: 0.4, description: "End the title drought — fans demand a silverware finish!" },
      { objective: "AttackingCricket", weight: 0.3, description: "Deliver explosive, boundary-filled entertainment." },
      { objective: "BalancedSpending", weight: 0.3, description: "Maintain financial discipline in auction spending." },
    ],
  },
  {
    id: "chn-titans",
    name: "Chennai Super Kings",
    shortName: "CSK",
    city: "Chennai",
    primaryColor: "#FDB913",
    secondaryColor: "#0A2240",
    fanExpectation: "Very High",
    fanVoices: [
      "Bottom in 2025, eighth in 2026, and now Thala is mentoring instead of walking out for the last few overs. We'll still whistle at Chepauk, but we want a playoff back.",
      "Ruturaj leads and Sanju is here, but Kartik Sharma cost ₹14.2 crore for 295 runs. Chepauk wants spin, and we keep buying batters.",
      "We traded Khaleel and Ellis away, so the death overs are thin. Bring Deepak Chahar home and find a spin all-rounder now Jadeja plays for Rajasthan.",
    ],
    difficulty: "Hard",
    mandates: [
      { objective: "TopFour", weight: 0.35, description: "Consistency is everything — secure a top-four playoff spot." },
      { objective: "IndianCore", weight: 0.35, description: "Build and retain a strong domestic Indian spine." },
      { objective: "DevelopYouth", weight: 0.3, description: "Groom the next generation under seasoned leaders." },
    ],
  },
  {
    id: "mum-warriors",
    name: "Mumbai Indians",
    shortName: "MI",
    city: "Mumbai",
    primaryColor: "#004B8D",
    secondaryColor: "#D1AB3E",
    fanExpectation: "Very High",
    fanVoices: [
      "Four wins, ninth place, no trophy since 2020. Hardik is gone and Rohit has the armband back, so the Paltan has no patience left.",
      "Rohit turns 40 in April, but he can still take a powerplay apart at Wankhede. Just don't burn Bumrah in the middle overs, save him for the death.",
      "Boult and Chahar are gone and Santner is carrying the spin alone. Spend the ₹32.6 crore on a wrist-spinner and a new-ball overseas pacer, then fill the bench.",
    ],
    difficulty: "Hard",
    mandates: [
      { objective: "WinTrophy", weight: 0.5, description: "Trophies are the baseline requirement for this empire." },
      { objective: "StayProfitable", weight: 0.25, description: "Keep squad salary structure balanced." },
      { objective: "BalancedSpending", weight: 0.25, description: "Acquire high-impact marquee players efficiently." },
    ],
  },
  {
    id: "kol-riders",
    name: "Kolkata Knight Riders",
    shortName: "KKR",
    city: "Kolkata",
    primaryColor: "#3A225D",
    secondaryColor: "#B3A369",
    fanExpectation: "High",
    fanVoices: [
      "Champions in 2024, then eighth and seventh. We paid ₹18 crore for Pathirana, who played one match, so Korbo Lorbo Jeetbo Re is hard to shout right now.",
      "Rahane retired and we still have no captain. Rinku is Eden's favourite and Cameron Green cost ₹25 crore, so pick someone before the first home game.",
      "We have ₹41.65 crore and eight slots, so no excuses. Get an overseas death-overs quick, maybe Boult for Eden's swing, and a keeper who can open.",
    ],
    difficulty: "Medium",
    mandates: [
      { objective: "ReachFinal", weight: 0.35, description: "Eden Gardens demands a finals appearance." },
      { objective: "AttackingCricket", weight: 0.3, description: "Play with aggressive spin and fearless hitting." },
      { objective: "IndianCore", weight: 0.35, description: "Nurture domestic stars alongside global talents." },
    ],
  },
  {
    id: "raj-royals",
    name: "Rajasthan Royals",
    shortName: "RR",
    city: "Jaipur",
    primaryColor: "#EA1A85",
    secondaryColor: "#004B8D",
    fanExpectation: "Medium",
    fanVoices: [
      "Vaibhav made 96 in Qualifier 2 and we still went out. Our only trophy is 2008, and being one win from the final again hurts.",
      "Vaibhav scored 776 runs at a strike rate of 237 as a fifteen-year-old, so leave his slot alone. Riyan Parag also needs your backing at the SMS.",
      "Hetmyer's gone, so who finishes at six? Spend the ₹27 crore on a proper power-hitter and pace cover, because Archer and Shami cannot bowl every game.",
    ],
    difficulty: "Medium",
    mandates: [
      { objective: "DevelopYouth", weight: 0.4, description: "Unearth raw young talents and develop them into superstars." },
      { objective: "MakePlayoffs", weight: 0.35, description: "Mount a strong title challenge with youth talent." },
      { objective: "StayProfitable", weight: 0.25, description: "Run a profitable, data-driven franchise." },
    ],
  },
  {
    id: "srh-strikers",
    name: "Sunrisers Hyderabad",
    shortName: "SRH",
    city: "Hyderabad",
    primaryColor: "#F7641D",
    secondaryColor: "#000000",
    fanExpectation: "High",
    fanVoices: [
      "Third in the league, then Vaibhav hit 97 off 29 and Rajasthan knocked us out. That's four Eliminator losses, more than any franchise.",
      "Ishan captained the first seven games and made 602 runs, so Cummins has real cover. Uppal flatters our batters, but we conceded 243 in the Eliminator.",
      "Head is out for 2027, so find an overseas opener who can keep pace with Abhishek in the powerplay. We have ₹40 crore, so use it.",
    ],
    difficulty: "Medium",
    mandates: [
      { objective: "AttackingCricket", weight: 0.4, description: "Shatter powerplay scoring records with fearless batting." },
      { objective: "MakePlayoffs", weight: 0.35, description: "Qualify for playoffs consistently." },
      { objective: "BalancedSpending", weight: 0.25, description: "Spend smart in auction lots." },
    ],
  },
  {
    id: "del-capitals",
    name: "Delhi Capitals",
    shortName: "DC",
    city: "Delhi",
    primaryColor: "#004792",
    secondaryColor: "#EF1B23",
    fanExpectation: "Medium",
    fanVoices: [
      "Nineteen seasons, no trophy, and sixth place in 2026. Rahul scored 593 runs and it still wasn't enough, so the problem is everywhere else.",
      "KL Rahul was just named captain and Pant is back at the Kotla. They both keep wicket, so tell us who plays where before the crowd starts arguing.",
      "Starc opted out, Kuldeep went to Lucknow and Natarajan to Hyderabad. With ₹39.5 crore and nine slots, buy a real pace spearhead and a wrist-spinner.",
    ],
    difficulty: "Medium",
    mandates: [
      { objective: "DevelopYouth", weight: 0.45, description: "Invest heavily in academy talent." },
      { objective: "MakePlayoffs", weight: 0.3, description: "Deliver playoff cricket for the capital." },
      { objective: "IndianCore", weight: 0.25, description: "Prioritize Indian match-winners." },
    ],
  },
  {
    id: "pun-kings",
    name: "Punjab Kings",
    shortName: "PBKS",
    city: "Mohali",
    primaryColor: "#DD1F2D",
    secondaryColor: "#A7A9AC",
    fanExpectation: "Medium",
    fanVoices: [
      "We were unbeaten after seven games, then lost six in a row and dropped catches we should have held. Fifth place after a 2025 final is hard to swallow.",
      "Shreyas is captain and Hardik just arrived for Arshdeep, so decide the batting order early. Mullanpur plays slow, and we still haven't worked out how to use it.",
      "Arshdeep bowled our death overs and now he's in Mumbai, and Jansen has pulled out. With ₹25 crore, we need a left-handed middle-order bat and overseas pace.",
    ],
    difficulty: "Medium",
    mandates: [
      { objective: "MakePlayoffs", weight: 0.4, description: "Break the long playoff drought!" },
      { objective: "DevelopYouth", weight: 0.35, description: "Build a stable, long-term squad core." },
      { objective: "StayProfitable", weight: 0.25, description: "Maintain strict budget control." },
    ],
  },
  {
    id: "luc-super-giants",
    name: "Lucknow Super Giants",
    shortName: "LSG",
    city: "Lucknow",
    primaryColor: "#0057B8",
    secondaryColor: "#FF6A00",
    fanExpectation: "Medium",
    fanVoices: [
      "Tenth place, four wins, first team out. Ekana was meant to be our fortress and we lost most of our home games.",
      "Pant has gone and we still have no captain. Markram or Pooran, just pick one before the auction. We can't walk into Ekana without a captain.",
      "Shami and Avesh are gone and we have the biggest purse, just over ₹50 crore. Spend it on proper fast bowlers before we think about another batter.",
    ],
    difficulty: "Medium",
    mandates: [
      { objective: "MakePlayoffs", weight: 0.4, description: "Establish dominant playoff tradition." },
      { objective: "AttackingCricket", weight: 0.3, description: "Play high-tempo, balanced T20 cricket." },
      { objective: "BalancedSpending", weight: 0.3, description: "Smart squad depth building." },
    ],
  },
  {
    id: "guj-titans",
    name: "Gujarat Titans",
    shortName: "GT",
    city: "Ahmedabad",
    primaryColor: "#1B2133",
    secondaryColor: "#E2B558",
    fanExpectation: "High",
    fanVoices: [
      "Aava De was loud at Motera and we still lost the final at home. Gill, Sudharsan and Buttler fell cheaply and nobody behind them could finish.",
      "Shubman made 732 runs and Rabada took 29 wickets, so the leaders delivered. The Motera boundaries are big, so we need Rashid and the spinners to choke the middle overs.",
      "We have ₹8.75 crore and three slots, the smallest purse in the league. Skip the big names, find a finisher to go with Tewatia and cover for Rabada.",
    ],
    difficulty: "Easy",
    mandates: [
      { objective: "TopFour", weight: 0.4, description: "Maintain elite winning culture at home venue." },
      { objective: "WinTrophy", weight: 0.35, description: "Chasing silverware every season." },
      { objective: "IndianCore", weight: 0.25, description: "Anchor squad with premier Indian match-winners." },
    ],
  },
];

// Exact 2026 IPL Roster Baselines provided by the user
export const ROSTER_2026_MAPPINGS: Record<string, Array<{ name: string; capped: "Capped" | "Uncapped" }>> = {
  "chn-titans": [
    { name: "Ruturaj Gaikwad", capped: "Capped" },
    { name: "Sanju Samson", capped: "Capped" },
    { name: "Kartik Sharma", capped: "Uncapped" },
    { name: "Shivam Dube", capped: "Capped" },
    { name: "Noor Ahmad", capped: "Capped" },
    { name: "Liam Livingstone", capped: "Capped" },
    { name: "Rahul Chahar", capped: "Capped" },
    { name: "Anshul Kamboj", capped: "Capped" },
    { name: "Dewald Brevis", capped: "Capped" },
    { name: "Akeal Hosein", capped: "Capped" },
    { name: "Jamie Overton", capped: "Capped" },
    { name: "Sarfaraz Khan", capped: "Capped" },
    { name: "Ayush Mhatre", capped: "Uncapped" },
    { name: "Urvil Patel", capped: "Uncapped" },
    { name: "Mukesh Choudhary", capped: "Uncapped" },
    { name: "Matt Henry", capped: "Capped" },
    { name: "Matthew Short", capped: "Capped" },
    { name: "Aman Khan", capped: "Uncapped" },
    { name: "Akash Madhwal", capped: "Uncapped" }
  ],
  "mum-warriors": [
    { name: "Jasprit Bumrah", capped: "Capped" },
    { name: "Arshdeep Singh", capped: "Capped" },
    { name: "Suryakumar Yadav", capped: "Capped" },
    { name: "Rohit Sharma", capped: "Capped" },
    { name: "Tilak Verma", capped: "Capped" },
    { name: "Naman Dhir", capped: "Uncapped" },
    { name: "Will Jacks", capped: "Capped" },
    { name: "Sherfane Rutherford", capped: "Capped" },
    { name: "Shardul Thakur", capped: "Capped" },
    { name: "Mitchell Santner", capped: "Capped" },
    { name: "Ryan Rickelton", capped: "Capped" },
    { name: "Quinton De Kock", capped: "Capped" },
    { name: "Corbin Bosch", capped: "Uncapped" },
    { name: "Ashwani Kumar", capped: "Uncapped" },
    { name: "Trent Boult", capped: "Capped" },
    { name: "Deepak Chahar", capped: "Capped" },
    { name: "Allah Ghazanfar", capped: "Capped" },
    { name: "Mahipal Lomror", capped: "Uncapped" },
    { name: "Mayank Markande", capped: "Capped" }
  ],
  "blr-royals": [
    { name: "Virat Kohli", capped: "Capped" },
    { name: "Josh Hazlewood", capped: "Capped" },
    { name: "Phil Salt", capped: "Capped" },
    { name: "Rajat Patidar", capped: "Capped" },
    { name: "Jitesh Sharma", capped: "Capped" },
    { name: "Bhuvneshwar Kumar", capped: "Capped" },
    { name: "Venkatesh Iyer", capped: "Capped" },
    { name: "Rasikh Dar", capped: "Uncapped" },
    { name: "Krunal Pandya", capped: "Capped" },
    { name: "Yash Dayal", capped: "Uncapped" },
    { name: "Tim David", capped: "Capped" },
    { name: "Suyash Sharma", capped: "Uncapped" },
    { name: "Devdutt Padikkal", capped: "Capped" },
    { name: "Jacob Duffy", capped: "Capped" },
    { name: "Nuwan Thushara", capped: "Capped" },
    { name: "Romario Shepherd", capped: "Capped" },
    { name: "Jordan Cox", capped: "Capped" },
    { name: "Jacob Bethell", capped: "Capped" },
    { name: "Swapnil Singh", capped: "Uncapped" }
  ],
  "kol-riders": [
    { name: "Cameron Green", capped: "Capped" },
    { name: "Rinku Singh", capped: "Capped" },
    { name: "Sunil Narine", capped: "Capped" },
    { name: "Varun Chakaravarthy", capped: "Capped" },
    { name: "Harshit Rana", capped: "Capped" },
    { name: "Ramandeep Singh", capped: "Capped" },
    { name: "Angkrish Raghuvanshi", capped: "Uncapped" },
    { name: "Finn Allen", capped: "Capped" },
    { name: "Vaibhav Arora", capped: "Uncapped" },
    { name: "Rovman Powell", capped: "Capped" },
    { name: "Tim Seifert", capped: "Capped" },
    { name: "Manish Pandey", capped: "Capped" },
    { name: "Anukul Roy", capped: "Uncapped" },
    { name: "Kartik Tyagi", capped: "Uncapped" },
    { name: "Matheesha Pathirana", capped: "Capped" },
    { name: "Mustafizur Rahman", capped: "Capped" },
    { name: "Rachin Ravindra", capped: "Capped" },
    { name: "Akash Deep", capped: "Capped" },
    { name: "Blessing Muzarabani", capped: "Capped" },
    { name: "Rahul Tripathi", capped: "Capped" },
    { name: "Umran Malik", capped: "Capped" }
  ],
  "del-capitals": [
    { name: "Axar Patel", capped: "Capped" },
    { name: "Rishabh Pant", capped: "Capped" },
    { name: "KL Rahul", capped: "Capped" },
    { name: "Tristan Stubbs", capped: "Capped" },
    { name: "Mukesh Kumar", capped: "Capped" },
    { name: "Ashutosh Sharma", capped: "Uncapped" },
    { name: "David Miller", capped: "Capped" },
    { name: "Lungisani Ngidi", capped: "Capped" },
    { name: "Kyle Jamieson", capped: "Capped" },
    { name: "Sameer Rizvi", capped: "Uncapped" },
    { name: "Prithvi Shaw", capped: "Capped" },
    { name: "Vipraj Nigam", capped: "Uncapped" },
    { name: "Madhav Tiwari", capped: "Uncapped" },
    { name: "Mitchell Starc", capped: "Capped" },
    { name: "Nitish Rana", capped: "Capped" },
    { name: "Abhishek Porel", capped: "Uncapped" },
    { name: "Pathum Nissanka", capped: "Capped" },
    { name: "Ben Duckett", capped: "Capped" },
    { name: "Dushmantha Chameera", capped: "Capped" },
    { name: "Rehan Ahmed", capped: "Capped" },
    { name: "Karun Nair", capped: "Capped" }
  ],
  "raj-royals": [
    { name: "Yashaswi Jaiswal", capped: "Capped" },
    { name: "Riyan Parag", capped: "Capped" },
    { name: "Ravindra Jadeja", capped: "Capped" },
    { name: "Dhruv Jurel", capped: "Capped" },
    { name: "Jofra Archer", capped: "Capped" },
    { name: "Md Shami", capped: "Capped" },
    { name: "Ravi Bishnoi", capped: "Capped" },
    { name: "Sandeep Sharma", capped: "Capped" },
    { name: "Nandre Burger", capped: "Capped" },
    { name: "Dasun Shanaka", capped: "Capped" },
    { name: "Vaibhav Suryavanshi", capped: "Capped" },
    { name: "Donovan Ferreira", capped: "Capped" },
    { name: "Shubham Dubey", capped: "Uncapped" },
    { name: "Manimaran Siddharth", capped: "Uncapped" },
    { name: "Lhuan-Dre Pretorious", capped: "Capped" },
    { name: "Brijesh Sharma", capped: "Uncapped" },
    { name: "Shimron Hetmyer", capped: "Capped" },
    { name: "Tushar Deshpande", capped: "Uncapped" },
    { name: "Adam Milne", capped: "Capped" },
    { name: "Kwena Maphaka", capped: "Capped" },
    { name: "Kuldeep Sen", capped: "Capped" },
    { name: "Yudhvir Charak", capped: "Uncapped" }
  ],
  "guj-titans": [
    { name: "Rashid Khan", capped: "Capped" },
    { name: "Shubman Gill", capped: "Capped" },
    { name: "Jos Buttler", capped: "Capped" },
    { name: "Mohammad Siraj", capped: "Capped" },
    { name: "Kagiso Rabada", capped: "Capped" },
    { name: "Prasidh Krishna", capped: "Capped" },
    { name: "Sai Sudharsan", capped: "Capped" },
    { name: "Jason Holder", capped: "Capped" },
    { name: "Harshal Patel", capped: "Capped" },
    { name: "Rahul Tewatia", capped: "Uncapped" },
    { name: "Washington Sundar", capped: "Capped" },
    { name: "Glenn Phillips", capped: "Capped" },
    { name: "Tom Banton", capped: "Capped" },
    { name: "R. Sai Kishore", capped: "Capped" },
    { name: "Mohd. Arshad Khan", capped: "Uncapped" },
    { name: "Anuj Rawat", capped: "Uncapped" },
    { name: "Nishant Sindhu", capped: "Uncapped" },
    { name: "Suryansh Shedge", capped: "Uncapped" },
    { name: "Shahrukh Khan", capped: "Uncapped" },
    { name: "Ishant Sharma", capped: "Capped" },
    { name: "Luke Wood", capped: "Capped" }
  ],
  "luc-super-giants": [
    { name: "Nicholas Pooran", capped: "Capped" },
    { name: "Kuldeep Yadav", capped: "Capped" },
    { name: "Mayank Yadav", capped: "Capped" },
    { name: "Josh Inglis", capped: "Capped" },
    { name: "Abdul Samad", capped: "Uncapped" },
    { name: "Ayush Badoni", capped: "Uncapped" },
    { name: "Mohsin Khan", capped: "Uncapped" },
    { name: "Mitchell Marsh", capped: "Capped" },
    { name: "Mukul Choudhary", capped: "Uncapped" },
    { name: "Shahbaz Ahmed", capped: "Capped" },
    { name: "Sam Curran", capped: "Capped" },
    { name: "Aiden Markram", capped: "Capped" },
    { name: "Himmat Singh", capped: "Uncapped" },
    { name: "Digvesh Rathi", capped: "Uncapped" },
    { name: "Prince Yadav", capped: "Uncapped" },
    { name: "Akash Singh", capped: "Uncapped" },
    { name: "Arjun Tendulkar", capped: "Uncapped" },
    { name: "Avesh Khan", capped: "Capped" },
    { name: "Anrich Nortje", capped: "Capped" },
    { name: "Wanindu Hasaranga", capped: "Capped" },
    { name: "George Linde", capped: "Capped" },
    { name: "Matthew Breetzke", capped: "Capped" }
  ],
  "srh-strikers": [
    { name: "Heinrich Klaasen", capped: "Capped" },
    { name: "Pat Cummins", capped: "Capped" },
    { name: "Abhishek Sharma", capped: "Capped" },
    { name: "Ishan Kishan", capped: "Capped" },
    { name: "Nitish Kumar Reddy", capped: "Capped" },
    { name: "T. Natarajan", capped: "Capped" },
    { name: "Syed Khaleel Ahmed", capped: "Capped" },
    { name: "Nathan Ellis", capped: "Capped" },
    { name: "Salil Arora", capped: "Uncapped" },
    { name: "Eshan Malinga", capped: "Uncapped" },
    { name: "Brydon Carse", capped: "Capped" },
    { name: "Aniket Verma", capped: "Uncapped" },
    { name: "Harsh Dubey", capped: "Uncapped" },
    { name: "Praful Hinge", capped: "Uncapped" },
    { name: "Sakib Hussain", capped: "Uncapped" },
    { name: "Shivang Kumar", capped: "Uncapped" },
    { name: "Travis Head", capped: "Capped" },
    { name: "Gerald Coetzee", capped: "Capped" },
    { name: "Jaydev Unadkat", capped: "Capped" },
    { name: "Kamindu Mendis", capped: "Capped" },
    { name: "Shivam Mavi", capped: "Capped" }
  ],
  "pun-kings": [
    { name: "Shreyas Iyer", capped: "Capped" },
    { name: "Hardik Pandya", capped: "Capped" },
    { name: "Yuzvendra Chahal", capped: "Capped" },
    { name: "Marcus Stoinis", capped: "Capped" },
    { name: "Gurnoor Brar", capped: "Uncapped" },
    { name: "Shashank Singh", capped: "Uncapped" },
    { name: "Prabhsimran Singh", capped: "Uncapped" },
    { name: "Priyansh Arya", capped: "Uncapped" },
    { name: "Cooper Connolly", capped: "Capped" },
    { name: "Azmatullah Omarzai", capped: "Capped" },
    { name: "Yash Thakur", capped: "Capped" },
    { name: "Harpreet Brar", capped: "Uncapped" },
    { name: "Xavier Bartlett", capped: "Capped" },
    { name: "Nehal Wadhera", capped: "Uncapped" },
    { name: "Mitch Owen", capped: "Uncapped" },
    { name: "Lockie Ferguson", capped: "Capped" }
  ]
};

// Match roster data and player-source data through the same canonical identity.
const NAME_TO_ROSTER_MAP = new Map<string, { teamId: string; capped: "Capped" | "Uncapped" }>();
for (const [teamId, list] of Object.entries(ROSTER_2026_MAPPINGS)) {
  for (const item of list) {
    NAME_TO_ROSTER_MAP.set(normalizePlayerIdentity(item.name), { teamId, capped: item.capped });
  }
}

function mapRoleToPlayerRole(bio: {
  Role?: string;
  Batting_Position?: string;
  Bowling_Type?: string;
  Bowling_Hand?: string;
  Batting_Hand?: string;
  Tags?: {
    Batting?: string[];
    Bowling?: string[];
    Fielding?: string[];
    Wicketkeeping?: string[];
    "Captaincy & Mentality"?: string[];
    "Availability & Fitness"?: string[];
  };
}): PlayerRole {
  const roleStr = bio.Role || "";
  const posStr = bio.Batting_Position || "";
  const bowlType = bio.Bowling_Type || "";

  if (roleStr.includes("Wicketkeeper")) return "Wicketkeeper-Batter";
  if (roleStr.includes("All-Rounder")) {
    if (posStr === "Opener" && /opener|powerplay maestro/i.test((bio.Tags?.Batting || []).join(" "))) {
      return "Opening Batter";
    }
    return "All-Rounder";
  }

  if (roleStr.includes("Bowler") || roleStr.includes("Bowling")) {
    if (bowlType === "Spin") return "Spin Bowler";
    return "Pace Bowler";
  }

  if (posStr === "Opener") return "Opening Batter";
  if (posStr === "Top-Order") return "Top-Order Batter";
  if (posStr === "Finisher") return "Finisher";
  if (posStr === "Middle-Order") return "Middle-Order Batter";

  const battingTags = (bio.Tags?.Batting || []).join(" ");
  if (roleStr.includes("Opener") || /opener|opening/i.test(battingTags)) return "Opening Batter";
  if (roleStr.includes("Finisher") || /finisher/i.test(battingTags)) return "Finisher";
  if (roleStr.includes("Top-Order") || /top-order|top order/i.test(battingTags)) return "Top-Order Batter";

  return "Middle-Order Batter";
}

function clampScore(v: number): number {
  return Math.max(5, Math.min(99, Math.round(v)));
}

export { PLAYER_RATING_OVERRIDES } from "@ifm/simulation-core";

const KNOWN_PLAYER_BOWLING_PROFILES: Record<string, { bowlingType: "Spin" | "Pace" | "None"; bowlingStyle: BowlingStyle; subRole?: any }> = {
  // Spin All-Rounders
  "ravindra jadeja":     { bowlingType: "Spin", bowlingStyle: "Left-arm Orthodox", subRole: "SPIN_ALLROUNDER" },
  "axar patel":          { bowlingType: "Spin", bowlingStyle: "Left-arm Orthodox", subRole: "SPIN_ALLROUNDER" },
  "washington sundar":   { bowlingType: "Spin", bowlingStyle: "Right-arm Off-spin", subRole: "SPIN_ALLROUNDER" },
  "krunal pandya":       { bowlingType: "Spin", bowlingStyle: "Left-arm Orthodox", subRole: "SPIN_ALLROUNDER" },
  "sunil narine":        { bowlingType: "Spin", bowlingStyle: "Right-arm Off-spin", subRole: "SPIN_ALLROUNDER" },
  "glenn maxwell":       { bowlingType: "Spin", bowlingStyle: "Right-arm Off-spin", subRole: "SPIN_ALLROUNDER" },
  "mitchell santner":    { bowlingType: "Spin", bowlingStyle: "Left-arm Orthodox", subRole: "SPIN_ALLROUNDER" },
  "swapnil singh":       { bowlingType: "Spin", bowlingStyle: "Left-arm Orthodox", subRole: "SPIN_ALLROUNDER" },
  "moeen ali":           { bowlingType: "Spin", bowlingStyle: "Right-arm Off-spin", subRole: "SPIN_ALLROUNDER" },
  "liam livingstone":    { bowlingType: "Spin", bowlingStyle: "Right-arm Leg-spin", subRole: "SPIN_ALLROUNDER" },
  "rahul tewatia":       { bowlingType: "Spin", bowlingStyle: "Right-arm Leg-spin", subRole: "SPIN_ALLROUNDER" },
  "shahbaz ahmed":       { bowlingType: "Spin", bowlingStyle: "Left-arm Orthodox", subRole: "SPIN_ALLROUNDER" },
  "wanindu hasaranga":   { bowlingType: "Spin", bowlingStyle: "Right-arm Leg-spin", subRole: "SPIN_ALLROUNDER" },
  "shakib al hasan":     { bowlingType: "Spin", bowlingStyle: "Left-arm Orthodox", subRole: "SPIN_ALLROUNDER" },
  "sikandar raza":       { bowlingType: "Spin", bowlingStyle: "Right-arm Off-spin", subRole: "SPIN_ALLROUNDER" },
  "riyan parag":         { bowlingType: "Spin", bowlingStyle: "Right-arm Leg-spin", subRole: "SPIN_ALLROUNDER" },
  "abhishek sharma":     { bowlingType: "Spin", bowlingStyle: "Left-arm Orthodox", subRole: "SPIN_ALLROUNDER" },
  "will jacks":          { bowlingType: "Spin", bowlingStyle: "Right-arm Off-spin", subRole: "SPIN_ALLROUNDER" },
  "aiden markram":       { bowlingType: "Spin", bowlingStyle: "Right-arm Off-spin", subRole: "SPIN_ALLROUNDER" },
  "jacob bethell":       { bowlingType: "Spin", bowlingStyle: "Left-arm Orthodox", subRole: "SPIN_ALLROUNDER" },
  "sai kishore":         { bowlingType: "Spin", bowlingStyle: "Left-arm Orthodox", subRole: "FINGER_SPINNER" },
  "r sai kishore":       { bowlingType: "Spin", bowlingStyle: "Left-arm Orthodox", subRole: "FINGER_SPINNER" },
  "harpreet brar":       { bowlingType: "Spin", bowlingStyle: "Left-arm Orthodox", subRole: "SPIN_ALLROUNDER" },
  "tanush kotian":       { bowlingType: "Spin", bowlingStyle: "Right-arm Off-spin", subRole: "SPIN_ALLROUNDER" },
  "nishant sindhu":      { bowlingType: "Spin", bowlingStyle: "Left-arm Orthodox", subRole: "SPIN_ALLROUNDER" },
  "manav suthar":        { bowlingType: "Spin", bowlingStyle: "Left-arm Orthodox", subRole: "SPIN_ALLROUNDER" },
  "hrithik shokeen":     { bowlingType: "Spin", bowlingStyle: "Right-arm Off-spin", subRole: "SPIN_ALLROUNDER" },
  "kumar kartikeya":     { bowlingType: "Spin", bowlingStyle: "Left-arm Orthodox", subRole: "SPIN_ALLROUNDER" },
  "kamindu mendis":      { bowlingType: "Spin", bowlingStyle: "Right-arm Off-spin", subRole: "SPIN_ALLROUNDER" },

  // Pure Spinners
  "rashid khan":         { bowlingType: "Spin", bowlingStyle: "Right-arm Leg-spin", subRole: "WRIST_SPINNER" },
  "varun chakaravarthy": { bowlingType: "Spin", bowlingStyle: "Right-arm Leg-spin", subRole: "MYSTERY_SPINNER" },
  "varun chakravarthy":  { bowlingType: "Spin", bowlingStyle: "Right-arm Leg-spin", subRole: "MYSTERY_SPINNER" },
  "kuldeep yadav":       { bowlingType: "Spin", bowlingStyle: "Left-arm Chinaman", subRole: "WRIST_SPINNER" },
  "yuzvendra chahal":    { bowlingType: "Spin", bowlingStyle: "Right-arm Leg-spin", subRole: "WRIST_SPINNER" },
  "ravi bishnoi":        { bowlingType: "Spin", bowlingStyle: "Right-arm Leg-spin", subRole: "WRIST_SPINNER" },
  "rahul chahar":        { bowlingType: "Spin", bowlingStyle: "Right-arm Leg-spin", subRole: "WRIST_SPINNER" },
  "noor ahmad":          { bowlingType: "Spin", bowlingStyle: "Left-arm Chinaman", subRole: "WRIST_SPINNER" },
  "allah ghazanfar":     { bowlingType: "Spin", bowlingStyle: "Right-arm Off-spin", subRole: "FINGER_SPINNER" },
  "suyash sharma":       { bowlingType: "Spin", bowlingStyle: "Right-arm Leg-spin", subRole: "WRIST_SPINNER" },
  "mayank markande":     { bowlingType: "Spin", bowlingStyle: "Right-arm Leg-spin", subRole: "WRIST_SPINNER" },
  "maheesh theekshana":  { bowlingType: "Spin", bowlingStyle: "Right-arm Off-spin", subRole: "MYSTERY_SPINNER" },
  "akeal hosein":        { bowlingType: "Spin", bowlingStyle: "Left-arm Orthodox", subRole: "FINGER_SPINNER" },

  // Pace All-Rounders
  "hardik pandya":       { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "PACE_ALLROUNDER" },
  "andre russell":       { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "PACE_ALLROUNDER" },
  "sam curran":          { bowlingType: "Pace", bowlingStyle: "Left-arm Medium", subRole: "PACE_ALLROUNDER" },
  "marcus stoinis":      { bowlingType: "Pace", bowlingStyle: "Right-arm Medium", subRole: "PACE_ALLROUNDER" },
  "nitish kumar reddy":  { bowlingType: "Pace", bowlingStyle: "Right-arm Medium", subRole: "PACE_ALLROUNDER" },
  "cameron green":       { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "PACE_ALLROUNDER" },
  "shardul thakur":      { bowlingType: "Pace", bowlingStyle: "Right-arm Medium", subRole: "PACE_ALLROUNDER" },
  "shivam dube":         { bowlingType: "Pace", bowlingStyle: "Right-arm Medium", subRole: "PACE_ALLROUNDER" },
  "romario shepherd":    { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "PACE_ALLROUNDER" },
  "venkatesh iyer":      { bowlingType: "Pace", bowlingStyle: "Right-arm Medium", subRole: "PACE_ALLROUNDER" },
  "marco jansen":        { bowlingType: "Pace", bowlingStyle: "Left-arm Fast", subRole: "PACE_ALLROUNDER" },
  "mitchell marsh":      { bowlingType: "Pace", bowlingStyle: "Right-arm Medium", subRole: "PACE_ALLROUNDER" },
  "jamie overton":       { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "PACE_ALLROUNDER" },
  "corbin bosch":        { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "PACE_ALLROUNDER" },
  "azmatullah omarzai":  { bowlingType: "Pace", bowlingStyle: "Right-arm Medium", subRole: "PACE_ALLROUNDER" },
  "daniel sams":         { bowlingType: "Pace", bowlingStyle: "Left-arm Fast", subRole: "PACE_ALLROUNDER" },
  "jason holder":        { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "PACE_ALLROUNDER" },
  "kyle mayers":         { bowlingType: "Pace", bowlingStyle: "Left-arm Medium", subRole: "PACE_ALLROUNDER" },
  "anshul kamboj":       { bowlingType: "Pace", bowlingStyle: "Right-arm Medium", subRole: "POWERPLAY_PACER" },

  // Pure Pacers
  "jasprit bumrah":      { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "DEATH_BOWLER" },
  "trent boult":         { bowlingType: "Pace", bowlingStyle: "Left-arm Fast", subRole: "POWERPLAY_PACER" },
  "mitchell starc":      { bowlingType: "Pace", bowlingStyle: "Left-arm Fast", subRole: "POWERPLAY_PACER" },
  "jofra archer":        { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "DEATH_BOWLER" },
  "kagiso rabada":       { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "DEATH_BOWLER" },
  "josh hazlewood":      { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "POWERPLAY_PACER" },
  "harshal patel":       { bowlingType: "Pace", bowlingStyle: "Right-arm Medium", subRole: "DEATH_BOWLER" },
  "matheesha pathirana": { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "DEATH_BOWLER" },
  "lockie ferguson":     { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "DEATH_BOWLER" },
  "harshit rana":        { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "POWERPLAY_PACER" },
  "nandre burger":       { bowlingType: "Pace", bowlingStyle: "Left-arm Fast", subRole: "POWERPLAY_PACER" },
  "t. natarajan":        { bowlingType: "Pace", bowlingStyle: "Left-arm Medium", subRole: "DEATH_BOWLER" },
  "t natarajan":         { bowlingType: "Pace", bowlingStyle: "Left-arm Medium", subRole: "DEATH_BOWLER" },
  "deepak chahar":       { bowlingType: "Pace", bowlingStyle: "Right-arm Medium", subRole: "POWERPLAY_PACER" },
  "prasidh krishna":     { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "POWERPLAY_PACER" },
  "anrich nortje":       { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "DEATH_BOWLER" },
  "mayank yadav":        { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "POWERPLAY_PACER" },
  "mustafizur rahman":   { bowlingType: "Pace", bowlingStyle: "Left-arm Medium", subRole: "DEATH_BOWLER" },
  "jaydev unadkat":      { bowlingType: "Pace", bowlingStyle: "Left-arm Medium", subRole: "DEATH_BOWLER" },
  "mohammad siraj":      { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "POWERPLAY_PACER" },
  "mohammed siraj":      { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "POWERPLAY_PACER" },
  "mohd. shami":         { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "POWERPLAY_PACER" },
  "mohammed shami":      { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "POWERPLAY_PACER" },
  "md shami":            { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "POWERPLAY_PACER" },
  "md. shami":           { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "POWERPLAY_PACER" },
  "adam milne":          { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "POWERPLAY_PACER" },
  "bhuvneshwar kumar":   { bowlingType: "Pace", bowlingStyle: "Right-arm Medium", subRole: "POWERPLAY_PACER" },
  "shivam mavi":         { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "POWERPLAY_PACER" },
  "arshdeep singh":      { bowlingType: "Pace", bowlingStyle: "Left-arm Medium", subRole: "DEATH_BOWLER" },
  "mukesh choudhary":    { bowlingType: "Pace", bowlingStyle: "Left-arm Medium", subRole: "POWERPLAY_PACER" },
  "syed khaleel ahmed":  { bowlingType: "Pace", bowlingStyle: "Left-arm Fast", subRole: "POWERPLAY_PACER" },
  "khaleel ahmed":       { bowlingType: "Pace", bowlingStyle: "Left-arm Fast", subRole: "POWERPLAY_PACER" },
  "yash dayal":          { bowlingType: "Pace", bowlingStyle: "Left-arm Medium", subRole: "POWERPLAY_PACER" },
  "nuwan thushara":      { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "DEATH_BOWLER" },
  "rasikh dar":          { bowlingType: "Pace", bowlingStyle: "Right-arm Medium", subRole: "POWERPLAY_PACER" },
  "vaibhav arora":       { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "POWERPLAY_PACER" },
  "sandeep sharma":      { bowlingType: "Pace", bowlingStyle: "Right-arm Medium", subRole: "DEATH_BOWLER" },
  "mohit sharma":        { bowlingType: "Pace", bowlingStyle: "Right-arm Medium", subRole: "DEATH_BOWLER" },
  "nathan ellis":        { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "DEATH_BOWLER" },
  "matt henry":          { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "POWERPLAY_PACER" },
  "tushar deshpande":    { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "POWERPLAY_PACER" },
  "umran malik":         { bowlingType: "Pace", bowlingStyle: "Right-arm Fast", subRole: "POWERPLAY_PACER" },
};

export function generatePlayerPool(): Player[] {
  const rand = seededRandom("ifm-real-ipl-seed-2026-v1");
  const players: Player[] = [];

  const rawList = rawFilteredPlayers as Array<{
    bio: {
      Name: string;
      Role: string;
      Base_Price?: string;
      Capped?: string;
      Country?: string;
      Age?: string;
      Batting_Hand?: string;
      Bowling_Hand?: string;
      Batting_Position?: string;
      Bowling_Type?: string;
      Tags?: {
        Batting?: string[];
        Bowling?: string[];
        Fielding?: string[];
        Wicketkeeping?: string[];
        "Captaincy & Mentality"?: string[];
        "Availability & Fitness"?: string[];
      };
    };
    raw_stats: {
      Runs: number;
      Balls: number;
      Dismissals: number;
      Wickets: number;
      Runs_Conceded: number;
      Balls_Bowled: number;
      SR: number;
      Batting_Average: number;
      Econ: number;
      Bowling_Average: number;
      Matches?: number;
      Innings?: number;
      Boundary_Pct?: number;
      Bowling_SR?: number;
    };
    career_stats?: {
      Matches?: number;
      Innings?: number;
      Runs?: number;
      Balls?: number;
      Wickets?: number;
      Runs_Conceded?: number;
      Balls_Bowled?: number;
      Batting_Average?: number;
      SR?: number;
      Econ?: number;
      Bowling_Average?: number;
    };
  }>;

  for (const item of rawList) {
    if (!item || !item.bio || !item.bio.Name) continue;
    const name = item.bio.Name;
    const lowerName = name.toLowerCase();
    const mappedRoster = NAME_TO_ROSTER_MAP.get(normalizePlayerIdentity(name));

    const country = item.bio.Country || "India";
    const isIndian = country === "India" || country === "IND";
    const age = parseInt(item.bio.Age || "26", 10) || 26;
    const role = mapRoleToPlayerRole(item.bio);

    const battingStyle: BattingStyle = item.bio.Batting_Hand?.includes("Left") ? "LHB" : "RHB";

    // Check known bowling profile fallback
    const knownProfile = KNOWN_PLAYER_BOWLING_PROFILES[lowerName];

    // Infer spin vs pace from JSON tags, role, or explicit Bowling_Type
    const rawTags = JSON.stringify(item.bio.Tags ?? "");
    const bowlingTags = (item.bio.Tags?.Bowling ?? []).join(" ");
    const hasSpinTag = /spin|orthodox|leg-break|googly|chinaman|off-spin|off-break/i.test(bowlingTags) || item.bio.Bowling_Type === "Spin" || role === "Spin Bowler";
    const hasPaceTag = /fast|medium|seam|swing|pace/i.test(bowlingTags) || item.bio.Bowling_Type === "Pace" || role === "Pace Bowler";

    let validBowlingType: "Spin" | "Pace" | "None" = "None";
    if (item.bio.Bowling_Type === "Spin" || item.bio.Bowling_Type === "Pace") {
      validBowlingType = item.bio.Bowling_Type;
    } else if (knownProfile?.bowlingType) {
      validBowlingType = knownProfile.bowlingType;
    } else {
      const roleStr = String(role);
      if (hasSpinTag && !hasPaceTag) {
        validBowlingType = "Spin";
      } else if (hasPaceTag) {
        validBowlingType = "Pace";
      } else if (roleStr === "Spin Bowler") {
        validBowlingType = "Spin";
      } else if (roleStr === "Pace Bowler" || roleStr === "All-Rounder") {
        validBowlingType = "Pace";
      }
    }

    const isSpin = validBowlingType === "Spin";
    const isPace = validBowlingType === "Pace";

    // Primary subRole resolution from JSON bio, fallback to known profile
    let subRole: any = (item.bio as any).Sub_Role || (item.bio as any).subRole || knownProfile?.subRole;

    // Primary bowling style resolution from known profile (if detailed) or JSON Bowling_Hand + Tags
    let bowlingStyle: BowlingStyle = "None";
    if (knownProfile?.bowlingStyle) {
      bowlingStyle = knownProfile.bowlingStyle;
    } else if (validBowlingType !== "None" && item.bio.Bowling_Hand) {
      const hand = item.bio.Bowling_Hand;
      if (hand.includes("Left")) {
        bowlingStyle = isSpin ? (/chinaman/i.test(bowlingTags) ? "Left-arm Chinaman" : "Left-arm Orthodox") : "Left-arm Medium";
      } else if (hand.includes("Right")) {
        bowlingStyle = isSpin ? (/leg-spin|leg-break|wrist/i.test(bowlingTags) ? "Right-arm Leg-spin" : "Right-arm Off-spin") : "Right-arm Fast";
      }
    }

    const raw = item.raw_stats;
    const scoutMatches = raw.Matches || Math.max(10, Math.round((raw.Runs + raw.Wickets * 15) / 25) + 15);
    const scoutInnings = raw.Innings || Math.max(8, Math.round(scoutMatches * 0.8));

    // Archetype-aware phase stat multipliers
    const isFinisher = role === "Finisher" || subRole === "FINISHER" || /finisher|death overs destroyer/i.test(rawTags);
    const isOpener = role === "Opening Batter" || subRole === "OPENER" || subRole === "WK_OPENER" || /powerplay maestro/i.test(rawTags);
    const isDeathBowler = subRole === "DEATH_BOWLER" || /yorker machine|death overs/i.test(rawTags);

    const ppSrMult = isOpener ? 1.08 : isFinisher ? 0.90 : 0.95;
    const deathSrMult = isFinisher ? 1.35 : isOpener ? 1.10 : 1.18;
    const deathEconAdd = isDeathBowler ? 0.8 : 1.8;

    const scoutStats: PlayerRawStats = {
      matches: scoutMatches,
      innings: scoutInnings,
      runs: raw.Runs || 0,
      ballsFaced: raw.Balls || 1,
      strikeRate: raw.SR || 125,
      average: raw.Batting_Average || 20,
      boundaryPercent: raw.Boundary_Pct ?? 12.5,
      dismissalRatePowerplay: 0.15,
      strikeRatePowerplay: (raw.SR || 125) * ppSrMult,
      averagePowerplay: (raw.Batting_Average || 20) * 0.9,
      strikeRateDeath: (raw.SR || 125) * deathSrMult,
      economyDeath: (raw.Econ || 8.0) + deathEconAdd,
      wickets: raw.Wickets || 0,
      economy: raw.Econ || (role.includes("Bowler") ? 8.0 : 0),
      bowlingAverage: raw.Bowling_Average || 28.0,
      bowlingStrikeRate: raw.Bowling_SR ?? (raw.Bowling_Average ? raw.Bowling_Average * 0.75 : 20.0),
      catchesTaken: Math.round(scoutMatches * 0.35),
      catchChances: Math.round(scoutMatches * 0.5),
      runOutInvolvements: Math.round(scoutMatches * 0.08),
      throwAccuracy: 75,
      recentFormImpactScores: [],
      closeMatchImpactAvg: clampScore(55 + Math.min(15, scoutMatches * 0.15)),
      knockoutImpactAvg: clampScore(55 + Math.min(15, scoutMatches * 0.15)),
      chaseSuccessRate: 0.55,
      statProvenance: {
        strikeRate: raw.SR ? "measured" : "approximated",
        average: raw.Batting_Average ? "measured" : "approximated",
        economy: raw.Econ ? "measured" : "approximated",
        bowlingAverage: raw.Bowling_Average ? "measured" : "approximated",
        phaseSplits: "approximated",
        fielding: "approximated",
      },
    };

    const career = item.career_stats || {
      Matches: 0,
      Innings: 0,
      Runs: 0,
      Balls: 0,
      Wickets: 0,
      Runs_Conceded: 0,
      Balls_Bowled: 0,
      Batting_Average: 0,
      SR: 0,
      Econ: 0,
      Bowling_Average: 0,
    };

    const cMatches = career.Matches || 0;
    const cInnings = career.Innings || 0;
    const cRuns = career.Runs || 0;
    const cBalls = career.Balls || 0;
    const cSR = career.SR || (cBalls > 0 ? +((cRuns / cBalls) * 100).toFixed(1) : 0);
    const cAvg = career.Batting_Average || (cInnings > 0 ? +(cRuns / cInnings).toFixed(2) : 0);
    const cWickets = career.Wickets || 0;
    const cEcon = career.Econ || 0;
    const cBowlAvg = career.Bowling_Average || 0;
    const cBowlSR = (career as any).Bowling_SR ?? (cWickets > 0 && career.Balls_Bowled ? +(career.Balls_Bowled / cWickets).toFixed(1) : (cBowlAvg ? +(cBowlAvg * 0.75).toFixed(1) : 0));

    const stats: PlayerRawStats = {
      matches: cMatches,
      innings: cInnings,
      runs: cRuns,
      ballsFaced: cBalls,
      strikeRate: cSR,
      average: cAvg,
      boundaryPercent: raw.Boundary_Pct ?? 12.5,
      dismissalRatePowerplay: 0.15,
      strikeRatePowerplay: cSR > 0 ? cSR * ppSrMult : (raw.SR || 125) * ppSrMult,
      averagePowerplay: cAvg > 0 ? cAvg * 0.9 : (raw.Batting_Average || 20) * 0.9,
      strikeRateDeath: cSR > 0 ? cSR * deathSrMult : (raw.SR || 125) * deathSrMult,
      economyDeath: (cEcon > 0 ? cEcon : (raw.Econ || 8.0)) + deathEconAdd,
      wickets: cWickets,
      economy: cEcon,
      bowlingAverage: cBowlAvg,
      bowlingStrikeRate: cBowlSR,
      catchesTaken: Math.round(cMatches * 0.35),
      catchChances: Math.round(cMatches * 0.5),
      runOutInvolvements: Math.round(cMatches * 0.08),
      throwAccuracy: 75,
      recentFormImpactScores: [],
      closeMatchImpactAvg: clampScore(55 + Math.min(15, cMatches * 0.15)),
      knockoutImpactAvg: clampScore(55 + Math.min(15, cMatches * 0.15)),
      chaseSuccessRate: 0.55,
      statProvenance: {
        strikeRate: "measured",
        average: "measured",
        economy: "measured",
        bowlingAverage: "measured",
        phaseSplits: "approximated",
        fielding: "approximated",
      },
    };

    const draftScore = (item as any).draft_score as number | undefined;
    const scoutConfidence = Math.round(75 + rand() * 20);
    const engineRatings = computeRatings(scoutStats, {
      age,
      role,
      captaincyExperienceMatches: scoutMatches > 80 ? 40 : 0,
      scoutConfidence,
      statsByTier: (item as any).stats_by_tier,
    });

    const validBattingPosition =
      (item.bio.Batting_Position as any) ||
      (role === "Opening Batter" ? "Opener" : role === "Finisher" ? "Finisher" : "Middle-Order");

    const override = PLAYER_RATING_OVERRIDES[lowerName];
    const draftBaseOVR = mapDraftScoreToBaseOVR(draftScore);

    // Sample-size weighted spline: Veterans rely 85% on performance stats, rookies rely more on draft reputation
    const statWeight = Math.min(0.85, 0.20 + (scoutMatches / 100) * 0.65);
    const draftWeight = 1.0 - statWeight;

    const dynamicBaseOVR = draftBaseOVR !== null
      ? engineRatings.overall * statWeight + draftBaseOVR * draftWeight
      : engineRatings.overall;

    const targetBaselineOVR = override?.ovr !== undefined ? override.ovr : dynamicBaseOVR;

    // Calculate sub-rating calibration shift for marquee overrides to keep UI math transparent
    const ovrShift = targetBaselineOVR - dynamicBaseOVR;

    const secondaryMult = computeSecondaryAdjustment({
      tags: item.bio.Tags,
      age,
      isIndian,
      role,
      battingPosition: validBattingPosition,
      statsByTier: (item as any).stats_by_tier,
    });

    const nameJitter = ((lowerName.charCodeAt(0) + lowerName.charCodeAt(lowerName.length - 1) + lowerName.length) % 5 - 2) * 0.75;
    const rawBlendedOVR = 50 + (targetBaselineOVR - 50) * secondaryMult + nameJitter;

    // Smooth Bottom Curve Normalization: stretch lower domestic scores linearly across 67-74 to avoid clustering
    const smoothOVR = rawBlendedOVR < 74
      ? 67 + Math.max(0, rawBlendedOVR - 47) * (7 / 27)
      : rawBlendedOVR;

    const finalOverall = override?.ovr !== undefined
      ? override.ovr
      : Math.round(clamp(smoothOVR, 67, 98));

    // Apply sub-rating scaling to keep sub-ratings and overall transparently aligned
    const scaledBat = engineRatings.batting > 0 ? engineRatings.batting + ovrShift * 0.8 : 0;
    const scaledBowl = engineRatings.bowling > 0 ? engineRatings.bowling + ovrShift * 0.8 : 0;

    let finalBatting = Math.round(clamp(50 + ((override?.bat !== undefined ? override.bat : scaledBat) - 50) * secondaryMult, 0, 99));
    let finalBowling = engineRatings.bowling === 0 && override?.bowl === undefined ? 0 : Math.round(clamp(50 + ((override?.bowl !== undefined ? override.bowl : scaledBowl) - 50) * secondaryMult, 0, 99));

    // Hard 67 rating floor protection for primary role skills
    if (role === "Opening Batter" || role === "Top-Order Batter" || role === "Middle-Order Batter" || role === "Finisher" || role === "Wicketkeeper-Batter") {
      finalBatting = Math.max(67, finalBatting, finalOverall - 5);
    } else if (role === "Pace Bowler" || role === "Spin Bowler") {
      finalBowling = Math.max(67, finalBowling, finalOverall - 5);
    } else if (role === "All-Rounder") {
      finalBatting = Math.max(67, finalBatting, finalOverall - 12);
      if (finalBowling > 0 || engineRatings.bowling > 0) {
        finalBowling = Math.max(67, finalBowling, finalOverall - 12);
      }
    }

    // Re-anchor phase sub-ratings post-blend with scaled offset
    const isBowlerRole = role === "Pace Bowler" || role === "Spin Bowler" || (role === "All-Rounder" && finalBowling > finalBatting);
    const mainSkill = isBowlerRole ? finalBowling : finalBatting;
    const clampedBattingPP = clamp(engineRatings.battingPowerplay + ovrShift * 0.5, finalBatting - 10, finalBatting + 10);
    const clampedBattingDeath = clamp(engineRatings.battingDeath + ovrShift * 0.5, finalBatting - 10, finalBatting + 12);
    const clampedBowlingPP = clamp(engineRatings.bowlingPowerplay + ovrShift * 0.5, finalBowling - 10, finalBowling + 10);
    const clampedBowlingDeath = clamp(engineRatings.bowlingDeath + ovrShift * 0.5, finalBowling - 10, finalBowling + 12);

    const clampedSpin = isBowlerRole ? engineRatings.spinRating : clamp(engineRatings.spinRating, finalBatting - 8, finalBatting + 8);
    const clampedPace = isBowlerRole ? engineRatings.paceRating : clamp(engineRatings.paceRating, finalBatting - 8, finalBatting + 8);

    // Compute potential ceiling post-blend using the final shifted overall
    const finalPotential = Math.round(computePotentialCeiling(finalOverall, age, scoutConfidence));
    const scoutAssessment = deriveScoutAssessment(finalOverall, age, finalPotential, scoutConfidence);

    const ratings: PlayerRatings = {
      ...engineRatings,
      overall: finalOverall,
      batting: finalBatting,
      bowling: finalBowling,
      powerplay: Math.round(isBowlerRole ? clampedBowlingPP : clampedBattingPP),
      deathOvers: Math.round(isBowlerRole ? clampedBowlingDeath : clampedBattingDeath),
      battingPowerplay: Math.round(clampedBattingPP),
      battingDeath: Math.round(clampedBattingDeath),
      bowlingPowerplay: Math.round(clampedBowlingPP),
      bowlingDeath: Math.round(clampedBowlingDeath),
      spinRating: Math.round(clampedSpin),
      paceRating: Math.round(clampedPace),
      potential: finalPotential,
      scoutAssessment,
    };

    // Apply mental/form overrides for marquee stars using override.ovr as anchor constant
    if (override) {
      if (override.bigMatch !== undefined) {
        ratings.bigMatch = override.bigMatch;
        ratings.pressure = Math.round(override.bigMatch * 0.95);
      }
      ratings.consistency = Math.round(70 + (override.ovr - 65) * 0.4);
      ratings.currentForm = Math.round(65 + (override.ovr - 65) * 0.5);
    }

    const preAuctionFranchiseId = mappedRoster?.teamId ?? getInitialContractFranchiseId(name, 2027) ?? null;
    const cappedStatus: "Capped" | "Uncapped" =
      item.bio.Capped === "Capped" || item.bio.Capped === "Uncapped"
        ? item.bio.Capped
        : mappedRoster?.capped ?? "Capped";

    if (!subRole) {
      if (role === "Wicketkeeper-Batter") {
        subRole = validBattingPosition === "Opener" || validBattingPosition === "Top-Order" ? "WK_OPENER" : "WK_MIDDLE";
      } else if (role === "All-Rounder") {
        subRole = validBowlingType === "Spin" ? "SPIN_ALLROUNDER" : "PACE_ALLROUNDER";
      } else if (role === "Opening Batter") {
        subRole = "OPENER";
      } else if (role === "Finisher") {
        subRole = "FINISHER";
      } else if (role === "Spin Bowler") {
        subRole = bowlingStyle.includes("Off-spin") || bowlingStyle.includes("Orthodox") ? "FINGER_SPINNER" : "WRIST_SPINNER";
      } else if (role === "Pace Bowler") {
        subRole = stats.economyDeath < 9.5 ? "DEATH_BOWLER" : "POWERPLAY_PACER";
      } else {
        subRole = "MIDDLE_ORDER";
      }
    }

    const player: Player = {
      id: nanoid(10),
      name,
      nationality: country,
      isIndian,
      age,
      role,
      battingPosition: validBattingPosition,
      bowlingType: validBowlingType,
      subRole,
      battingStyle,
      bowlingStyle,
      isOverseas: !isIndian,
      cappedStatus,
      preAuctionFranchiseId,
      acquisitionPriceCr: getInitialContractPrice(name, preAuctionFranchiseId, 2027),
      fitnessPct: Math.round(85 + rand() * 15),
      injuryStatus: "Fit",
      injuryType: null,
      injuryWeeksRemaining: 0,
      morale: "Motivated",
      confidence: Math.round(65 + (ratings.overall / 100) * 30),
      stats,
      careerStats: item.career_stats
        ? {
            seasonNumber: 0,
            matches: item.career_stats.Matches || 0,
            innings: item.career_stats.Innings || 0,
            runs: item.career_stats.Runs || 0,
            ballsFaced: item.career_stats.Balls || 0,
            strikeRate: item.career_stats.SR || 0,
            average: item.career_stats.Batting_Average || 0,
            fours: 0,
            sixes: 0,
            fifties: 0,
            hundreds: 0,
            highScore: 0,
            isHighScoreNotOut: false,
            wickets: item.career_stats.Wickets || 0,
            overs: item.career_stats.Balls_Bowled ? +(item.career_stats.Balls_Bowled / 6).toFixed(1) : 0,
            runsConceded: item.career_stats.Runs_Conceded || 0,
            economy: item.career_stats.Econ || 0,
            bowlingAverage: item.career_stats.Bowling_Average || 0,
            bestBowlingWickets: 0,
            bestBowlingRuns: 0,
            catchesTaken: 0,
          }
        : {
            seasonNumber: 0,
            matches: 0,
            innings: 0,
            runs: 0,
            ballsFaced: 0,
            strikeRate: 0,
            average: 0,
            fours: 0,
            sixes: 0,
            fifties: 0,
            hundreds: 0,
            highScore: 0,
            isHighScoreNotOut: false,
            wickets: 0,
            overs: 0,
            runsConceded: 0,
            economy: 0,
            bowlingAverage: 0,
            bestBowlingWickets: 0,
            bestBowlingRuns: 0,
            catchesTaken: 0,
          },
      ratings,
      market: { marketValueCr: 0, auctionDemand: "High", salaryExpectationCr: 0, isHiddenGem: false },
      franchiseId: null, // Empty squad initially!
      contractYearsRemaining: Math.round(1 + rand() * 3),
      currentSeasonStats: createEmptySeasonStats(1),
      seasonHistory: {},
      tags: [
        ...(item.bio.Tags?.Batting || []),
        ...(item.bio.Tags?.Bowling || []),
        ...(item.bio.Tags?.Fielding || []),
        ...(item.bio.Tags?.Wicketkeeping || []),
        ...((item.bio.Tags as any)?.["Captaincy & Mentality"] || []),
        ...((item.bio.Tags as any)?.["Availability & Fitness"] || []),
      ],
    };

    applyAuctionSkills(player, item as (typeof rawFilteredPlayers)[number], override);
    const emv = computeEMV(player, { remainingEliteSupplyForRole: 3, marketInflation: 1.0 });
    player.market = {
      marketValueCr: emv,
      auctionDemand: classifyDemand(emv),
      salaryExpectationCr: +(emv * 0.9).toFixed(2),
      isHiddenGem: ratings.overall >= 82 && emv < 4,
    };

    players.push(player);
  }

  return players;
}

export function generateFranchises(players: Player[]): Franchise[] {
  return FRANCHISE_DEFS.map((def) => ({
    id: def.id,
    name: def.name,
    shortName: def.shortName,
    primaryColor: def.primaryColor,
    secondaryColor: def.secondaryColor,
    city: def.city,
    fanExpectation: def.fanExpectation,
    fanVoices: def.fanVoices,
    difficulty: def.difficulty,
    purseRemainingCr: 120, // Full ₹120 Cr starting purse for Mega Auction
    purseCapCr: 120,       // ₹120 Cr official cap
    wageBillCr: 0,
    rtmCardsRemaining: 2,
    boardConfidence: 60,
    boardMandates: def.mandates,
    squadPlayerIds: [],    // Empty initial squad! Built from Retention + Auction
    trophies: 0,
    history: [],
    currentStreak: { type: "None" as const, count: 0 },
    longestWinStreakThisSeason: 0,
    seasonRecord: { won: 0, lost: 0 },
    facilities: {
      medicalFacilityLevel: 2,
      trainingAcademyLevel: 2,
      analyticsSuiteLevel: 2,
      stadiumInfrastructureLevel: 2,
    },
    staff: {
      groundStaff: { name: "Ramesh Kumar (Pitch Curator)", pitchPreference: "Balanced" },
      medicalHead: { name: "Dr. Patrick Farhart", rehabSpeedBoostPct: 40 },
      battingCoach: { name: "Vikram Rathour", formBoostPct: 20 },
      bowlingCoach: { name: "Bharat Arun", economyBoostPct: 15 },
    },
    homePitchCondition: "Balanced",
  }));
}

export const MINOR_INJURY_TYPES = ["Hamstring tightness", "Side strain", "Ankle niggle", "Back spasm", "Groin strain"];
export const INJURY_TYPES = { minor: MINOR_INJURY_TYPES, major: ["Stress fracture", "ACL strain", "Shoulder dislocation", "Torn hamstring", "Stress reaction in the back"] };
