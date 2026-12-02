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
    next:{dayId:'pull', lead:'back', whenLabel:'WED 18 NOV · 6:00 PM', title:'Pull Day', focus:'Back and biceps', minutes:60, exercises:6, note:'Today is a rest day. Recover well.'},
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
  // Workout plan (UI only). TODO: backend/AI: replace with GET /workout-plan (see services/workout.service.js).
  // Each exercise has a `priority` (1 = most important): "Shorten workout" keeps the lowest numbers first.
  // `shorten` holds the wording the AI would write for that day's shortened version.
  workoutPlan:{
    syncedWithSchedule:true, equipment:'Dumbbells and mat', activeDay:'pull',
    days:[
    {id:'push', tab:'Mon · Push', title:'Push Day', focus:'Chest, shoulders and triceps', dateLabel:'Mon 16 Nov', timeLabel:null, status:'done', minutes:60,
     shorten:{lead:'chest', headline:'Chest and shoulders stay the priority', skippedNote:'These are extra work, so the main presses come first.'},
     exercises:[
      {name:'Dumbbell floor press', cue:'Lie on your back, press up smoothly with elbows at 45°.', sets:3, reps:'10', restSec:60, equipment:'Dumbbells', priority:1},
      {name:'Dumbbell shoulder press', cue:'Sit tall, press overhead without arching your back.', sets:3, reps:'10', restSec:60, equipment:'Dumbbells', priority:2},
      {name:'Push-up', cue:'Keep your body in a line, lower your chest to the floor.', sets:3, reps:'8', restSec:60, equipment:'Bodyweight', priority:3},
      {name:'Lateral raise', cue:'Lift your arms out to the sides to shoulder height.', sets:3, reps:'12', restSec:45, equipment:'Dumbbells', priority:4},
      {name:'Overhead triceps extension', cue:'Lower the weight behind your head, press back up.', sets:3, reps:'12', restSec:45, equipment:'Dumbbells', priority:5},
      {name:'Floor chest fly', cue:'Open your arms wide, then hug the weight back up.', sets:2, reps:'12', restSec:45, equipment:'Dumbbells', priority:6}
     ]},
    {id:'pull', tab:'Wed · Pull', title:'Pull Day', focus:'Back and biceps', dateLabel:'Wed 18 Nov', timeLabel:'6:00 PM', status:'upcoming', minutes:60,
     shorten:{lead:'back', headline:'Back stays the priority', skippedNote:'These are extra work, so the back lifts come first.'},
     exercises:[
      {name:'Romanian deadlift', cue:'Hinge at the hips, keep your back flat, lower to mid-shin.', sets:3, reps:'10', restSec:75, equipment:'Dumbbells', priority:2},
      {name:'One-arm dumbbell row', cue:'Pull the weight to your hip and squeeze your back.', sets:3, reps:'10 / side', restSec:60, equipment:'Dumbbells', priority:1},
      {name:'Bent-over reverse fly', cue:'Lean forward, lift arms out wide, lead with your elbows.', sets:3, reps:'12', restSec:45, equipment:'Dumbbells', priority:3},
      {name:'Prone Y raise', cue:'Lie face down, lift your arms into a Y, lower slowly.', sets:2, reps:'12', restSec:45, equipment:'Mat', priority:5},
      {name:'Dumbbell curl', cue:'Elbows by your sides, curl up, lower for 3 seconds.', sets:3, reps:'10', restSec:45, equipment:'Dumbbells', priority:4},
      {name:'Hammer curl', cue:'Palms facing in, keep your wrists straight.', sets:2, reps:'12', restSec:45, equipment:'Dumbbells', priority:6}
     ]},
    {id:'legs', tab:'Fri · Legs', title:'Leg Day', focus:'Quads, hamstrings, glutes and calves', dateLabel:'Fri 20 Nov', timeLabel:'6:00 PM', status:'upcoming', minutes:60,
     shorten:{lead:'leg', headline:'Legs stay the priority', skippedNote:'These are extra work, so the main leg lifts come first.'},
     exercises:[
      {name:'Goblet squat', cue:'Hold a weight at your chest, sit down between your hips.', sets:3, reps:'10', restSec:75, equipment:'Dumbbells', priority:1},
      {name:'Reverse lunge', cue:'Step back, bend both knees, push through the front foot.', sets:3, reps:'8 / side', restSec:60, equipment:'Dumbbells', priority:2},
      {name:'Dumbbell hip thrust', cue:'Shoulders on the floor, drive your hips up and squeeze.', sets:3, reps:'12', restSec:60, equipment:'Dumbbells', priority:3},
      {name:'Glute bridge', cue:'Press through your heels, lift your hips, squeeze.', sets:3, reps:'12', restSec:45, equipment:'Mat', priority:5},
      {name:'Standing calf raise', cue:'Rise onto your toes, pause, lower slowly.', sets:3, reps:'15', restSec:45, equipment:'Dumbbells', priority:4},
      {name:'Wall sit', cue:'Back against the wall, thighs parallel to the floor.', sets:2, reps:'30 sec', restSec:45, equipment:'Bodyweight', priority:6}
     ]}
    ]
  },
  // What "Regenerate" returns in the mock (a different set of exercises on the same split). TODO: backend/AI: the AI builds this.
  // Sessions the schedule can place when someone changes their training days (Core, Cardio, Upper, Lower, Full body). Same shape as workoutPlan.days.
  // They are not tabs on the workout plan screen; the schedule, the shorten dialog and the workout session find them by id (see services/workout.service.js getPlanDay).
  // TODO: backend/AI: the real plan has one session per schedule day, so this list goes away.
  extraSessions:[
    {id:'core', tab:'Core Day', title:'Core Day', focus:'Abs, obliques and lower back', dateLabel:'This week', timeLabel:null, status:'upcoming', minutes:60,
     shorten:{lead:'core', headline:'Core stays the priority', skippedNote:'These are extra work, so the main moves come first.'},
     exercises:[
      {name:'Dead bug', cue:'Press your lower back down, lower opposite arm and leg slowly.', sets:3, reps:'10 / side', restSec:45, equipment:'Mat', priority:1},
      {name:'Plank', cue:'Forearms down, hold your body in one line.', sets:3, reps:'40 sec', restSec:45, equipment:'Mat', priority:2},
      {name:'Side plank', cue:'Stack your feet, lift your hips, keep your neck long.', sets:3, reps:'30 sec', restSec:45, equipment:'Mat', priority:3},
      {name:'Bird dog', cue:'Reach long, keep your hips level, pause for a second.', sets:3, reps:'10 / side', restSec:45, equipment:'Mat', priority:4},
      {name:'Russian twist', cue:'Lean back a little, turn from your ribs, not your arms.', sets:3, reps:'20', restSec:45, equipment:'Dumbbells', priority:5},
      {name:'Back extension on the floor', cue:'Lie face down, lift your chest a little, lower slowly.', sets:2, reps:'12', restSec:45, equipment:'Mat', priority:6}
     ]},
    {id:'cardio', tab:'Cardio Day', title:'Cardio Day', focus:'Heart and lungs', dateLabel:'This week', timeLabel:null, status:'upcoming', minutes:60,
     shorten:{lead:'cardio', headline:'Steady effort stays the priority', skippedNote:'These are extra work, so the main moves come first.'},
     exercises:[
      {name:'March in place', cue:'Lift your knees, swing your arms, find an easy pace.', sets:3, reps:'60 sec', restSec:30, equipment:'Bodyweight', priority:1},
      {name:'Jumping jacks', cue:'Land softly and breathe out as you jump.', sets:3, reps:'40 sec', restSec:30, equipment:'Bodyweight', priority:2},
      {name:'High knees', cue:'Drive your knees up, stay tall, keep your core tight.', sets:3, reps:'30 sec', restSec:30, equipment:'Bodyweight', priority:3},
      {name:'Skater steps', cue:'Step side to side, touch down with the opposite hand.', sets:3, reps:'30 sec', restSec:30, equipment:'Bodyweight', priority:4},
      {name:'Mountain climbers', cue:'Hands under your shoulders, run your knees in.', sets:3, reps:'30 sec', restSec:30, equipment:'Mat', priority:5},
      {name:'Slow cool-down walk', cue:'Walk it out until your breathing is easy again.', sets:1, reps:'3 min', restSec:30, equipment:'Bodyweight', priority:6}
     ]},
    {id:'upper', tab:'Upper Day', title:'Upper Day', focus:'Chest, back, shoulders and arms', dateLabel:'This week', timeLabel:null, status:'upcoming', minutes:60,
     shorten:{lead:'upper-body', headline:'Upper body stays the priority', skippedNote:'These are extra work, so the main moves come first.'},
     exercises:[
      {name:'Dumbbell floor press', cue:'Lie on your back, press up smoothly with elbows at 45°.', sets:3, reps:'10', restSec:60, equipment:'Dumbbells', priority:1},
      {name:'One-arm dumbbell row', cue:'Pull the weight to your hip and squeeze your back.', sets:3, reps:'10 / side', restSec:60, equipment:'Dumbbells', priority:2},
      {name:'Dumbbell shoulder press', cue:'Sit tall, press overhead without arching your back.', sets:3, reps:'10', restSec:60, equipment:'Dumbbells', priority:3},
      {name:'Dumbbell curl', cue:'Elbows by your sides, curl up, lower for 3 seconds.', sets:3, reps:'10', restSec:45, equipment:'Dumbbells', priority:4},
      {name:'Overhead triceps extension', cue:'Lower the weight behind your head, press back up.', sets:3, reps:'12', restSec:45, equipment:'Dumbbells', priority:5},
      {name:'Lateral raise', cue:'Lift your arms out to the sides to shoulder height.', sets:2, reps:'12', restSec:45, equipment:'Dumbbells', priority:6}
     ]},
    {id:'lower', tab:'Lower Day', title:'Lower Day', focus:'Legs and glutes', dateLabel:'This week', timeLabel:null, status:'upcoming', minutes:60,
     shorten:{lead:'leg', headline:'Legs stay the priority', skippedNote:'These are extra work, so the main moves come first.'},
     exercises:[
      {name:'Goblet squat', cue:'Hold a weight at your chest, sit down between your hips.', sets:3, reps:'10', restSec:75, equipment:'Dumbbells', priority:1},
      {name:'Romanian deadlift', cue:'Hinge at the hips, keep your back flat, lower to mid-shin.', sets:3, reps:'10', restSec:75, equipment:'Dumbbells', priority:2},
      {name:'Reverse lunge', cue:'Step back, bend both knees, push through the front foot.', sets:3, reps:'8 / side', restSec:60, equipment:'Dumbbells', priority:3},
      {name:'Glute bridge', cue:'Press through your heels, lift your hips, squeeze.', sets:3, reps:'12', restSec:45, equipment:'Mat', priority:4},
      {name:'Standing calf raise', cue:'Rise onto your toes, pause, lower slowly.', sets:3, reps:'15', restSec:45, equipment:'Dumbbells', priority:5},
      {name:'Wall sit', cue:'Back against the wall, thighs parallel to the floor.', sets:2, reps:'30 sec', restSec:45, equipment:'Bodyweight', priority:6}
     ]},
    {id:'full-body', tab:'Full Body Day', title:'Full Body Day', focus:'Your whole body', dateLabel:'This week', timeLabel:null, status:'upcoming', minutes:60,
     shorten:{lead:'full-body', headline:'Big lifts stay the priority', skippedNote:'These are extra work, so the main moves come first.'},
     exercises:[
      {name:'Goblet squat', cue:'Hold a weight at your chest, sit down between your hips.', sets:3, reps:'10', restSec:75, equipment:'Dumbbells', priority:1},
      {name:'Dumbbell floor press', cue:'Lie on your back, press up smoothly with elbows at 45°.', sets:3, reps:'10', restSec:60, equipment:'Dumbbells', priority:2},
      {name:'One-arm dumbbell row', cue:'Pull the weight to your hip and squeeze your back.', sets:3, reps:'10 / side', restSec:60, equipment:'Dumbbells', priority:3},
      {name:'Romanian deadlift', cue:'Hinge at the hips, keep your back flat, lower to mid-shin.', sets:3, reps:'10', restSec:75, equipment:'Dumbbells', priority:4},
      {name:'Plank', cue:'Forearms down, hold your body in one line.', sets:2, reps:'40 sec', restSec:45, equipment:'Mat', priority:5},
      {name:'Dumbbell curl', cue:'Elbows by your sides, curl up, lower for 3 seconds.', sets:2, reps:'10', restSec:45, equipment:'Dumbbells', priority:6}
     ]}
  ],
  workoutPlanAlt:{
    syncedWithSchedule:true, equipment:'Dumbbells and mat', activeDay:'pull',
    days:[
    {id:'push', tab:'Mon · Push', title:'Push Day', focus:'Chest, shoulders and triceps', dateLabel:'Mon 16 Nov', timeLabel:null, status:'done', minutes:60,
     shorten:{lead:'chest', headline:'Chest and shoulders stay the priority', skippedNote:'These are extra work, so the main presses come first.'},
     exercises:[
      {name:'Arnold press', cue:'Rotate your palms as you press overhead, keep your ribs down.', sets:3, reps:'10', restSec:60, equipment:'Dumbbells', priority:1},
      {name:'Pike push-up', cue:'Hips high, lower the top of your head toward the floor.', sets:3, reps:'8', restSec:60, equipment:'Bodyweight', priority:2},
      {name:'Dumbbell squeeze press', cue:'Press the weights together as you push up from the floor.', sets:3, reps:'12', restSec:45, equipment:'Dumbbells', priority:3},
      {name:'Front raise', cue:'Lift to shoulder height, lower over two seconds.', sets:3, reps:'12', restSec:45, equipment:'Dumbbells', priority:4},
      {name:'Close-grip push-up', cue:'Hands under your shoulders, elbows brushing your sides.', sets:3, reps:'8', restSec:60, equipment:'Bodyweight', priority:5},
      {name:'Triceps kickback', cue:'Hinge forward, straighten your arm back, pause.', sets:2, reps:'12', restSec:45, equipment:'Dumbbells', priority:6}
     ]},
    {id:'pull', tab:'Wed · Pull', title:'Pull Day', focus:'Back and biceps', dateLabel:'Wed 18 Nov', timeLabel:'6:00 PM', status:'upcoming', minutes:60,
     shorten:{lead:'back', headline:'Back stays the priority', skippedNote:'These are extra work, so the back lifts come first.'},
     exercises:[
      {name:'Dumbbell deadlift', cue:'Push your hips back, keep the weights close to your legs.', sets:3, reps:'10', restSec:75, equipment:'Dumbbells', priority:2},
      {name:'Renegade row', cue:'Plank position, row one weight to your hip without twisting.', sets:3, reps:'8 / side', restSec:60, equipment:'Dumbbells', priority:1},
      {name:'Dumbbell pullover', cue:'Lie on the mat, arc the weight overhead and back.', sets:3, reps:'12', restSec:45, equipment:'Dumbbells', priority:3},
      {name:'Superman hold', cue:'Lie face down, lift arms and legs, hold and breathe.', sets:2, reps:'30 sec', restSec:45, equipment:'Mat', priority:5},
      {name:'Concentration curl', cue:'Elbow against your thigh, curl up slowly.', sets:3, reps:'10 / side', restSec:45, equipment:'Dumbbells', priority:4},
      {name:'Zottman curl', cue:'Curl palms up, rotate at the top, lower palms down.', sets:2, reps:'10', restSec:45, equipment:'Dumbbells', priority:6}
     ]},
    {id:'legs', tab:'Fri · Legs', title:'Leg Day', focus:'Quads, hamstrings, glutes and calves', dateLabel:'Fri 20 Nov', timeLabel:'6:00 PM', status:'upcoming', minutes:60,
     shorten:{lead:'leg', headline:'Legs stay the priority', skippedNote:'These are extra work, so the main leg lifts come first.'},
     exercises:[
      {name:'Sumo squat', cue:'Wide stance, toes out, sit down between your knees.', sets:3, reps:'10', restSec:75, equipment:'Dumbbells', priority:1},
      {name:'Walking lunge', cue:'Take long steps, keep your front knee over your toes.', sets:3, reps:'8 / side', restSec:60, equipment:'Dumbbells', priority:2},
      {name:'Single-leg glute bridge', cue:'One heel down, lift your hips, keep them level.', sets:3, reps:'10 / side', restSec:45, equipment:'Mat', priority:3},
      {name:'Dumbbell split squat', cue:'Back foot behind you, lower straight down.', sets:3, reps:'8 / side', restSec:60, equipment:'Dumbbells', priority:4},
      {name:'Single-leg calf raise', cue:'Hold a wall, rise high, lower slowly.', sets:3, reps:'12 / side', restSec:45, equipment:'Bodyweight', priority:5},
      {name:'Plank', cue:'Forearms down, hold your body in one line.', sets:2, reps:'40 sec', restSec:45, equipment:'Mat', priority:6}
     ]}
    ]
  },
  // Workout schedule (UI only). TODO: backend/AI: replace with GET /schedule (see services/schedule.service.js).
  // The week is Mon 16 - Sun 22 Nov with "today" on Tue 17, as in the design. Wednesday says 6:00 PM everywhere (tile and Next up).
  schedule:{
    weekLabel:'16–22 Nov',
    availability:{days:['mon','wed','fri'], sessionMinutes:60},
    days:[
      {key:'mon', name:'Mon', date:16, short:'Push', title:'Push Day', time:null, minutes:60, done:true, today:false},
      {key:'tue', name:'Tue', date:17, short:null, title:null, time:null, minutes:null, done:false, today:true},
      {key:'wed', name:'Wed', date:18, short:'Pull', title:'Pull Day', time:'6:00 PM', minutes:60, done:false, today:false},
      {key:'thu', name:'Thu', date:19, short:null, title:null, time:null, minutes:null, done:false, today:false},
      {key:'fri', name:'Fri', date:20, short:'Legs', title:'Leg Day', time:'6:00 PM', minutes:60, done:false, today:false},
      {key:'sat', name:'Sat', date:21, short:null, title:null, time:null, minutes:null, done:false, today:false},
      {key:'sun', name:'Sun', date:22, short:null, title:null, time:null, minutes:null, done:false, today:false}
    ],
    nextUp:{title:'Pull Day', whenLabel:'Wednesday 18 Nov · 6:00 PM', minutes:60, exercises:6, equipment:'Dumbbells and mat', note:'Back and biceps. Have water ready and warm up for 5 minutes.'},
    reminders:{email:true, scheduleChanges:true},
    streak:{current:3}
  },
  // Supplement guide (UI only). TODO: backend/AI: replace with GET /supplements and GET /supplements/:id (see services/supplement.service.js).
  // General information only. Keep the wording cautious: no doses beyond what a product label or clinician would say.
  supplementGuide:{
    goal:'Lean bulking',
    banner:'Supplements are optional. They can’t replace good nutrition, sleep or rest.',
    disclaimer:'General information only. Not medical advice.',
    optionalNote:['Food, sleep and training come first.', 'Supplements can’t replace them.'],
    checklist:['Do you really need it?', 'Pick a tested, reputable product.', 'Follow the label dose.', 'Ask a clinician if you have a health condition.'],
    items:[
      {id:'protein', name:'Whey or plant protein', tag:'Common support',
       why:'Helps fill your daily protein gap when food alone falls short.',
       safety:'Check labels and choose tested products. Skip if dairy-sensitive.',
       whatItIs:['A powder made from milk (whey) or from plants such as pea or soy.', 'It is a convenient way to add protein to your day.'],
       whyUse:['Helps you reach your daily protein target when meals fall short.', 'Easy to mix and carry.', 'Works best alongside regular training and enough food.'],
       how:['Often mixed with water or milk as a shake, or added to food.', 'Count it toward your daily protein. It is not extra on top.', 'Always follow the product label.'],
       safetyList:['Read the label and choose a tested, reputable product.', 'Plant protein is an option if dairy does not suit you.', 'Stop and ask a doctor if you feel unwell.'],
       clinician:['You have kidney concerns', 'You have a milk allergy or dairy sensitivity', 'You are pregnant or breastfeeding', 'You take regular medication']},
      {id:'creatine', name:'Creatine monohydrate', tag:'Strength support',
       why:'May support repeated high-intensity efforts like lifting.',
       safety:'Drink enough water. Ask a doctor if you have kidney concerns.',
       whatItIs:['A compound your body already uses for quick bursts of energy.', 'It is also found in meat and fish.'],
       whyUse:['May support strength and power in repeated efforts.', 'Often used alongside regular resistance training.', 'Results depend on consistent training, food and sleep.'],
       how:['3–5 g a day, taken consistently. Timing isn’t critical.', 'Mix with water or a drink you like.', 'Always follow the product label.'],
       safetyList:['Drink enough water through the day.', 'Choose a tested, reputable product.', 'Stop and ask a doctor if you feel unwell.'],
       clinician:['You have kidney concerns', 'You are pregnant or breastfeeding', 'You are under 18', 'You take regular medication']},
      {id:'vitamin-d', name:'Vitamin D', tag:'General health',
       why:'Supports bone and muscle health, especially with low sun exposure.',
       safety:'Dose matters. Get advice before taking high amounts.',
       whatItIs:['A vitamin your body makes when your skin gets sunlight.', 'It is also found in oily fish and fortified foods.'],
       whyUse:['Supports bone and muscle health.', 'Some people get less from the sun, for example when they are mostly indoors.', 'Food and safe time outside also help.'],
       how:['The right amount differs from person to person. Ask a clinician or pharmacist what suits you.', 'Many labels suggest taking it with a meal.', 'Always follow the product label.'],
       safetyList:['More is not better. Very high amounts can cause harm.', 'Check how much you already get from other products.', 'Ask a clinician if you are unsure whether you need it.'],
       clinician:['You have kidney concerns', 'You are pregnant or breastfeeding', 'You are under 18', 'You take regular medication']}
    ]
  },
  // Community feed (UI only). TODO: backend: replace with GET /community/posts (see services/community.service.js).
  // Order = newest first. `mine` posts belong to the signed-in person; `inFeed: false` keeps them out of "For you" until they post again.
  community:{
    me:{id:'u1', name:'Alex Morgan'},
    // Authors the person follows (by authorId) and post ids they saved. TODO: backend: these come from the server.
    following:['u3','u5'],
    saved:[],
    posts:[
      {id:'p1', authorId:'u2', author:'Jamie Rivera', when:'2 hours ago', topic:'Beginner strength', mine:false, inFeed:true, likes:24, liked:false,
       text:'First week done! Three workouts felt impossible last month. Turns out starting small really helps.',
       image:{src:'../../assets/images/community/first-week.svg', alt:'A gym mat with two dumbbells and a water bottle on a wooden floor'},
       comments:[
         {id:'c1', author:'Sam Lee', when:'1h ago', text:'That’s a big win. The first week is the hardest!'},
         {id:'c2', author:'Maria Santos', when:'45m ago', text:'Love this. What weights are you using?'},
         {id:'c3', author:'Ken Villanueva', when:'20m ago', text:'Keep it up! Consistency wins.'}]},
      {id:'p2', authorId:'u3', author:'Taylor Chen', when:'4 hours ago', topic:'Nutrition', mine:false, inFeed:true, likes:12, liked:false,
       text:'What’s your go-to quick breakfast? Oats, yogurt and a banana have made my mornings much easier.', image:null,
       comments:[
         {id:'c4', author:'Priya Nair', when:'3h ago', text:'Overnight oats with berries for me.'},
         {id:'c5', author:'Marcus Reyes', when:'3h ago', text:'Eggs on toast. Ready in five minutes.'},
         {id:'c6', author:'Sam Lee', when:'2h ago', text:'Greek yogurt with a little honey.'},
         {id:'c7', author:'Ken Villanueva', when:'2h ago', text:'Same as you, plus peanut butter.'},
         {id:'c8', author:'Maria Santos', when:'1h ago', text:'Smoothie if I am in a hurry.'},
         {id:'c9', author:'Jamie Rivera', when:'1h ago', text:'Thanks for asking, saving these ideas.'}]},
      {id:'p3', authorId:'u4', author:'Priya Nair', when:'Yesterday', topic:'Mobility', mine:false, inFeed:true, likes:9, liked:false,
       text:'Ten minutes of stretching after work has made my back feel so much better. Small habit, big difference.', image:null,
       comments:[{id:'c10', author:'Taylor Chen', when:'Yesterday', text:'Going to try this tonight.'}]},
      {id:'p4', authorId:'u5', author:'Marcus Reyes', when:'Yesterday', topic:'Running', mine:false, inFeed:true, likes:17, liked:false,
       text:'Ran 3 km without stopping today. Slow pace, but I did not walk once.', image:null,
       comments:[
         {id:'c11', author:'Jamie Rivera', when:'Yesterday', text:'Slow and steady wins. Well done!'},
         {id:'c12', author:'Sam Lee', when:'Yesterday', text:'That is a great start.'}]},
      {id:'m1', authorId:'u1', author:'Alex Morgan', when:'Today', topic:'Beginner strength', mine:true, inFeed:false, likes:12, liked:false,
       text:'Finished Pull Day. First week done and feeling strong! Thanks everyone for the encouragement.', image:null, streak:3,
       comments:[
         {id:'c13', author:'Jamie Rivera', when:'1h ago', text:'Proud of you!'},
         {id:'c14', author:'Taylor Chen', when:'1h ago', text:'Nice work, Alex.'}]},
      {id:'m2', authorId:'u1', author:'Alex Morgan', when:'Yesterday', topic:'Nutrition', mine:true, inFeed:false, likes:8, liked:false,
       text:'Oats, yogurt and a banana are now my go-to breakfast. Quick, easy and keeps me full until lunch.', image:null,
       comments:[{id:'c15', author:'Priya Nair', when:'Yesterday', text:'Same here, it works.'}]}
    ]
  },
  // Profile settings (UI only). TODO: backend: replace with GET /me/profile (see services/profile.service.js).
  profile:{
    name:'Alex Morgan', email:'alex.morgan@example.com', password:'Password1',
    // The saved assessment answers. The plan summary on the profile page is worked out from these (see services/profile.service.js).
    assessment:{age:28, sex:'male', height:175, weight:75, activity:'moderate', goal:'lean-bulk', experience:'beginner', days:['mon','wed','fri'], session:60, equipment:'dumbbells-mat'},
    notifications:{workoutReminders:true, scheduleChanges:true}
  },
  // Dashboard before the assessment is done (0.4b). TODO: backend: GET /dashboard returns {state: 'empty', ...this shape} until the plan exists (see services/dashboard.service.js).
  dashboardEmpty:{
    greeting:'Welcome', tagline:'Let’s set up your plan.',
    hero:{title:'Let’s build your plan', text:'Answer a few quick questions and we’ll create your workouts, weekly schedule and nutrition targets.', minutes:3},
    features:[
      {key:'workout', title:'Workout plan', text:'A routine built for your goal, experience and equipment.'},
      {key:'schedule', title:'Weekly schedule', text:'Sessions placed on the days you can train, with rest days.'},
      {key:'nutrition', title:'Nutrition targets', text:'Calories and macros with a plain-language explanation.'}
    ],
    links:[
      {label:'Explore the community', href:'community.html'},
      {label:'Profile settings', href:'profile-settings.html'},
      {label:'How we use your answers', href:'../legal/privacy.html'}
    ],
    disclaimer:'General fitness guidance only. Not medical advice.'
  },
  supplements:[],exercises:[],posts:[],users:[],reports:[]
};