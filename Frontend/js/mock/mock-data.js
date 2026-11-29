export const MOCK={
  user:{name:'Alex Morgan',email:'alex.morgan@example.com',role:'user'},
  // Demo accounts for the auth screens (UI only). TODO: backend - remove once real auth exists.
  // Returning user: alex.morgan@example.com / Password1  (assessment done -> dashboard)
  accounts:[{name:'Alex Morgan',email:'alex.morgan@example.com',password:'Password1',role:'user',assessmentDone:true}],
  targets:{bmr:1724,tdee:2371,calories:2570,protein:140,carbs:345,fat:70},
  week:[{day:'Mon',type:'Push Day',status:'done'},{day:'Tue',type:'Rest'},{day:'Wed',type:'Pull Day'},{day:'Thu',type:'Rest'},{day:'Fri',type:'Leg Day'},{day:'Sat',type:'Rest'},{day:'Sun',type:'Rest'}],
  // Dashboard (UI only). TODO: backend/AI: replace with GET /dashboard (see services/dashboard.service.js).
  dashboard:{
    greeting:'Good afternoon', dateLabel:'Tuesday, 17 Nov', tagline:'Small steps, real progress.',
    next:{whenLabel:'WED 18 NOV · 6:00 PM', title:'Pull Day', focus:'Back and biceps', minutes:60, exercises:6, note:'Today is a rest day. Recover well.'},
    weekProgress:{done:1, total:3, next:'Wednesday at 6 PM'},
    streak:{current:3, best:5},
    targetGoal:'lean-gain target',
    // percent = share of daily calories, progress = how much of the target is logged today (drives the bar)
    macroMeta:{protein:{percent:22, progress:50}, carbs:{percent:54, progress:90}, fats:{percent:24, progress:40}},
    weekRange:'16–22 Nov',
    weekDays:[
      {day:'Mon', type:'Push Day', state:'done',     detail:'✓ Done'},
      {day:'Tue', type:'Rest day', state:'today',    detail:'Today'},
      {day:'Wed', type:'Pull Day', state:'upcoming', detail:'6:00 PM'},
      {day:'Thu', type:'Rest day', state:'rest',     detail:'Recover'},
      {day:'Fri', type:'Leg Day',  state:'upcoming', detail:'6:00 PM'},
      {day:'Sat', type:'Rest day', state:'rest',     detail:'Recover'},
      {day:'Sun', type:'Rest day', state:'rest',     detail:'Recover'}
    ],
    habit:{text:'Add a protein source to lunch: eggs, tofu, fish or chicken.', footer:'Small changes count.'},
    shortcuts:[
      {label:'Supplement guide', href:'supplement-guide.html'},
      {label:'Community', href:'community.html'},
      {label:'Download plan PDF', action:'download-plan'}
    ]
  },
  // Nutrition plan (UI only). The numbers (bmr, tdee, calories, macros) come from `targets` above.
  // TODO: backend/AI: replace with GET /nutrition-plan. The AI writes `guidance` and `meals` from the person's goal, level and food preferences.
  nutrition:{
    goal:{key:'lean-gain', label:'Lean bulking', level:'Beginner'},
    guidance:{
      lead:'A flexible starting point, not a strict rule.',
      body:'A small calorie surplus supports your goal without a big jump in food intake. Review your energy and weight in 2–3 weeks, then adjust gradually.',
      note:'These targets stay the same if you shorten a workout.'
    },
    disclaimer:'Estimates only. Ask a dietitian for medical needs.',
    mealsNote:'Adapt to your taste and schedule',
    meals:[
      {name:'Breakfast', desc:'Oats, milk, banana and eggs', kcal:620},
      {name:'Lunch', desc:'Chicken or tofu, rice and vegetables', kcal:780},
      {name:'Snack', desc:'Yogurt, fruit and nuts', kcal:370},
      {name:'Dinner', desc:'Fish or beans, potatoes and greens', kcal:800}
    ],
    pdf:{workoutSummary:'3 training days · 18 exercises'}
  },
  supplements:[],exercises:[],posts:[],users:[],reports:[]
};