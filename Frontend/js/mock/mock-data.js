export const MOCK={
  user:{name:'Alex Morgan',email:'alex.morgan@example.com',role:'user'},
  // Demo accounts for the auth screens (UI only). TODO: backend - remove once real auth exists.
  // Returning user: alex.morgan@example.com / Password1  (assessment done -> dashboard)
  accounts:[
    {name:'Alex Morgan',email:'alex.morgan@example.com',password:'Password1',role:'user',assessmentDone:true},
    // Admin demo account: admin@example.com / Password1 -> pages/admin/overview.html (see ROUTES in services/auth.service.js)
    {name:'Gym Bai Admin',email:'admin@example.com',password:'Password1',role:'admin',assessmentDone:true}
  ],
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
    // Member profiles by authorId, for everyone except the signed-in person (u1), whose own details come from services/profile.service.js.
    // avatar: image URL or null (initials). bio: up to 160 characters. since: 'YYYY-MM', the month they started working out, or null.
    // TODO: backend: GET /community/authors/:authorId/profile sends these; the server also adds the author's avatar, bio and tenure to every post and comment.
    people:{
      u2:{name:'Jamie Rivera', avatar:'../../assets/images/community/avatars/jamie.svg', bio:'Three workouts a week and learning as I go.', since:'2026-01'},
      u3:{name:'Taylor Chen', avatar:'../../assets/images/community/avatars/taylor.svg', bio:'Meal prep on Sundays. Oats forever.', since:'2025-09'},
      u4:{name:'Priya Nair', avatar:'../../assets/images/community/avatars/priya.svg', bio:'Morning stretches and mobility work.', since:'2024-06'},
      u5:{name:'Marcus Reyes', avatar:'../../assets/images/community/avatars/marcus.svg', bio:'Strength first, cardio second.', since:'2023-02'},
      u6:{name:'Sam Lee', avatar:'../../assets/images/community/avatars/sam.svg', bio:'Weekend runner, weekday lifter.', since:'2025-04'},
      u7:{name:'Maria Santos', avatar:'../../assets/images/community/avatars/maria.svg', bio:'Yoga on Mondays, squats on Wednesdays.', since:'2022-11'},
      u8:{name:'Ken Villanueva', avatar:'../../assets/images/community/avatars/ken.svg', bio:'New to the gym. Learning one rep at a time.', since:'2025-12'}
    },
    // Authors the person follows (by authorId) and post ids they saved. TODO: backend: these come from the server.
    following:['u3','u5'],
    saved:[],
    posts:[
      {id:'p1', authorId:'u2', author:'Jamie Rivera', when:'2 hours ago', topic:'Beginner strength', mine:false, inFeed:true, likes:24, liked:false,
       text:'First week done! Three workouts felt impossible last month. Turns out starting small really helps.',
       image:{src:'../../assets/images/community/first-week.svg', alt:'A gym mat with two dumbbells and a water bottle on a wooden floor'},
       comments:[
         {id:'c1', authorId:'u6', author:'Sam Lee', when:'1h ago', text:'That’s a big win. The first week is the hardest!'},
         {id:'c2', authorId:'u7', author:'Maria Santos', when:'45m ago', text:'Love this. What weights are you using?'},
         {id:'c3', authorId:'u8', author:'Ken Villanueva', when:'20m ago', text:'Keep it up! Consistency wins.'}]},
      {id:'p2', authorId:'u3', author:'Taylor Chen', when:'4 hours ago', topic:'Nutrition', mine:false, inFeed:true, likes:12, liked:false,
       text:'What’s your go-to quick breakfast? Oats, yogurt and a banana have made my mornings much easier.', image:null,
       comments:[
         {id:'c4', authorId:'u4', author:'Priya Nair', when:'3h ago', text:'Overnight oats with berries for me.'},
         {id:'c5', authorId:'u5', author:'Marcus Reyes', when:'3h ago', text:'Eggs on toast. Ready in five minutes.'},
         {id:'c6', authorId:'u6', author:'Sam Lee', when:'2h ago', text:'Greek yogurt with a little honey.'},
         {id:'c7', authorId:'u8', author:'Ken Villanueva', when:'2h ago', text:'Same as you, plus peanut butter.'},
         {id:'c8', authorId:'u7', author:'Maria Santos', when:'1h ago', text:'Smoothie if I am in a hurry.'},
         {id:'c9', authorId:'u2', author:'Jamie Rivera', when:'1h ago', text:'Thanks for asking, saving these ideas.'}]},
      {id:'p3', authorId:'u4', author:'Priya Nair', when:'Yesterday', topic:'Mobility', mine:false, inFeed:true, likes:9, liked:false,
       text:'Ten minutes of stretching after work has made my back feel so much better. Small habit, big difference.', image:null,
       comments:[{id:'c10', authorId:'u3', author:'Taylor Chen', when:'Yesterday', text:'Going to try this tonight.'}]},
      {id:'p4', authorId:'u5', author:'Marcus Reyes', when:'Yesterday', topic:'Running', mine:false, inFeed:true, likes:17, liked:false,
       text:'Ran 3 km without stopping today. Slow pace, but I did not walk once.', image:null,
       comments:[
         {id:'c11', authorId:'u2', author:'Jamie Rivera', when:'Yesterday', text:'Slow and steady wins. Well done!'},
         {id:'c12', authorId:'u6', author:'Sam Lee', when:'Yesterday', text:'That is a great start.'}]},
      {id:'m1', authorId:'u1', author:'Alex Morgan', when:'Today', topic:'Beginner strength', mine:true, inFeed:false, likes:12, liked:false,
       text:'Finished Pull Day. First week done and feeling strong! Thanks everyone for the encouragement.', image:null, streak:3,
       comments:[
         {id:'c13', authorId:'u2', author:'Jamie Rivera', when:'1h ago', text:'Proud of you!'},
         {id:'c14', authorId:'u3', author:'Taylor Chen', when:'1h ago', text:'Nice work, Alex.'}]},
      {id:'m2', authorId:'u1', author:'Alex Morgan', when:'Yesterday', topic:'Nutrition', mine:true, inFeed:false, likes:8, liked:false,
       text:'Oats, yogurt and a banana are now my go-to breakfast. Quick, easy and keeps me full until lunch.', image:null,
       comments:[{id:'c15', authorId:'u4', author:'Priya Nair', when:'Yesterday', text:'Same here, it works.'}]}
    ]
  },
  // Profile settings (UI only). TODO: backend: replace with GET /me/profile (see services/profile.service.js).
  profile:{
    name:'Alex Morgan', email:'alex.morgan@example.com', password:'Password1',
    // The saved assessment answers. The plan summary on the profile page is worked out from these (see services/profile.service.js).
    assessment:{age:28, sex:'male', height:175, weight:75, activity:'moderate', goal:'lean-bulk', experience:'beginner', days:['mon','wed','fri'], session:60, equipment:'dumbbells-mat'},
    notifications:{workoutReminders:true, scheduleChanges:true},
    // Public profile: shown on community posts and in the profile view. avatar: image URL (the mock keeps a small data URL) or null for the initials.
    // bio: up to 160 characters. since: 'YYYY-MM', the month the person started working out, or null. TODO: backend: GET /me/profile sends these.
    details:{avatar:'../../assets/images/community/avatars/alex.svg', bio:'Lifting after work and building the habit. Small steps, real progress.', since:'2026-03'}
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
  // Admin section (UI only). Everything admin lives under MOCK.admin so the empty reset arrays at the bottom of this object can never overwrite it.
  // Read it only through services/admin.service.js. TODO: backend: replace with the /admin/* endpoints listed there.
  admin:{
    // Fixed mock facts. `today` matches the other mock screens (Tuesday 17 Nov 2026).
    // `offsets` = rows the real library would have beyond the sample rows below, so the overview shows the designed totals (1,284 users, 86 exercises, 12 published supplements).
    meta:{today:'2026-11-17', newUsersThisWeek:36, offsets:{users:1274, exercises:76, supplementsPublished:8, supplementsDrafts:0}},
    // 11b / 11h. role: 'user' | 'admin'. status: 'active' | 'suspended'. joined = ISO date. lastActive = worded text.
    users:[
      {id:'u1', name:'Alex Morgan', email:'alex.morgan@example.com', role:'user', joined:'2026-11-12', lastActive:'Today', posts:2, status:'active'},
      {id:'u2', name:'Jamie Rivera', email:'jamie.rivera@example.com', role:'user', joined:'2026-11-10', lastActive:'Today', posts:1, status:'active'},
      {id:'u3', name:'Taylor Chen', email:'taylor.chen@example.com', role:'user', joined:'2026-11-09', lastActive:'Yesterday', posts:1, status:'active'},
      {id:'u6', name:'Sam Lee', email:'sam.lee@example.com', role:'user', joined:'2026-11-05', lastActive:'Today', posts:0, status:'active'},
      {id:'u7', name:'Maria Santos', email:'maria.santos@example.com', role:'user', joined:'2026-11-17', lastActive:'Today', posts:2, status:'active'},
      {id:'u8', name:'Joel Reyes', email:'joel.reyes@example.com', role:'user', joined:'2026-11-17', lastActive:'Today', posts:0, status:'suspended'},
      {id:'u9', name:'Ana Cruz', email:'ana.cruz@example.com', role:'user', joined:'2026-11-16', lastActive:'Yesterday', posts:0, status:'active'},
      {id:'u10', name:'Ken Villanueva', email:'ken.v@example.com', role:'user', joined:'2026-11-16', lastActive:'Yesterday', posts:3, status:'active'},
      {id:'a1', name:'Gym Bai Admin', email:'admin@example.com', role:'admin', joined:'2026-10-01', lastActive:'Today', posts:0, status:'active'},
      {id:'u11', name:'Lia Mendoza', email:'lia.mendoza@example.com', role:'user', joined:'2026-11-15', lastActive:'2 days ago', posts:0, status:'active'}
    ],
    // 11e / 11g. status: 'active' | 'draft'. Only active exercises are used by the AI planner.
    exercises:[
      {id:'ex1', name:'Romanian deadlift', muscle:'Hamstrings, back', equipment:'Dumbbells', level:'Beginner', status:'active', instructions:'Hold the weights in front of your thighs. Push your hips back with a soft knee bend, lower until you feel a stretch, then stand tall.', updated:'2026-11-12'},
      {id:'ex2', name:'One-arm dumbbell row', muscle:'Back', equipment:'Dumbbells', level:'Beginner', status:'active', instructions:'Rest one hand on a bench. Pull the weight toward your hip, pause, then lower slowly.', updated:'2026-11-12'},
      {id:'ex3', name:'Bent-over reverse fly', muscle:'Rear shoulders', equipment:'Dumbbells', level:'Beginner', status:'active', instructions:'Hinge forward with a flat back. Raise both arms out to the sides, then lower with control.', updated:'2026-11-08'},
      {id:'ex4', name:'Dumbbell floor press', muscle:'Chest', equipment:'Dumbbells', level:'Beginner', status:'active', instructions:'Lie on your back with knees bent. Press the weights up over your chest, then lower until your upper arms touch the floor.', updated:'2026-11-08'},
      {id:'ex5', name:'Glute bridge', muscle:'Glutes', equipment:'Mat', level:'Beginner', status:'active', instructions:'Lie on your back with knees bent. Press through your heels to lift your hips, squeeze, then lower.', updated:'2026-11-05'},
      {id:'ex6', name:'Goblet squat', muscle:'Quads, glutes', equipment:'Dumbbells', level:'Beginner', status:'active', instructions:'Hold one weight at your chest. Sit down between your knees with your chest tall, then stand up.', updated:'2026-11-05'},
      {id:'ex7', name:'Plank', muscle:'Core', equipment:'Mat', level:'Beginner', status:'active', instructions:'Rest on your forearms and toes with your body in a straight line. Hold and keep breathing.', updated:'2026-11-02'},
      {id:'ex8', name:'Push-up', muscle:'Chest, triceps', equipment:'Bodyweight', level:'Beginner', status:'draft', instructions:'Hands under your shoulders, body in a straight line. Lower your chest toward the floor, then press back up.', updated:'2026-10-30'},
      {id:'ex9', name:'Dumbbell shoulder press', muscle:'Shoulders', equipment:'Dumbbells', level:'Intermediate', status:'active', instructions:'Start with the weights at shoulder height. Press overhead without arching your back, then lower slowly.', updated:'2026-10-28'},
      {id:'ex10', name:'Standing calf raise', muscle:'Calves', equipment:'Bodyweight', level:'Beginner', status:'active', instructions:'Stand tall and rise onto your toes, pause at the top, then lower slowly.', updated:'2026-10-26'}
    ],
    // 11f / 11l. Plain-language text that feeds the explanations on the Nutrition plan page. Numbers are NOT edited here (they come from fixed formulas).
    // TODO: content review: wording below is draft copy written for the mock. A person should review it before launch.
    nutritionEntries:[
      {id:'n1', title:'Protein basics', summary:'Why protein matters and how much to aim for.', text:'Protein helps your body repair and build muscle. Your daily target is based on your weight and goal.', status:'published', updated:'2026-11-12'},
      {id:'n2', title:'Calories and your goal', summary:'What a surplus, deficit or maintenance means.', text:'Calories are the energy your food gives you. Eating a little more than you use supports gaining, a little less supports losing, and about the same keeps your weight steady.', status:'published', updated:'2026-11-12'},
      {id:'n3', title:'Carbs for training', summary:'Using carbs for energy around workouts.', text:'Carbs are your body’s main fuel for training. Rice, oats, potatoes and fruit before or after a session can help you feel ready and recover.', status:'published', updated:'2026-11-08'},
      {id:'n4', title:'Healthy fats', summary:'Why fats matter and where to find them.', text:'Fats help your body absorb some vitamins and support hormones. Nuts, seeds, olive oil, eggs and oily fish are common sources.', status:'published', updated:'2026-11-08'},
      {id:'n5', title:'Eating on a busy day', summary:'Simple meal rhythm ideas.', text:'', status:'draft', updated:'2026-11-02'},
      {id:'n6', title:'Safe calorie limits', summary:'Why very low targets are flagged.', text:'Very low calorie targets can leave you tired and short of nutrients. If a target looks too low, we flag it and suggest talking to a dietitian or doctor.', status:'published', updated:'2026-10-30'}
    ],
    // 11d / 11k. goals use these keys: 'lean-bulk' | 'cutting' | 'conditioning' | 'maintenance' (all four = "All goals"). status: 'published' | 'draft'.
    // The first three ids match the user-facing guide in MOCK.supplementGuide. TODO: backend: one source of truth for both.
    supplements:[
      {id:'protein', name:'Whey or plant protein', goals:['lean-bulk','maintenance'], status:'published', updated:'2026-11-12', benefits:'Helps fill your daily protein gap when food alone falls short.', commonUse:'Often mixed with water or milk as a shake. Count it toward your daily protein.', safety:'Check labels and choose tested products. Skip if dairy-sensitive.'},
      {id:'creatine', name:'Creatine monohydrate', goals:['lean-bulk','conditioning'], status:'published', updated:'2026-11-12', benefits:'May support strength and power in repeated efforts.', commonUse:'3–5 g a day, taken consistently.', safety:'Drink enough water. Ask a doctor first if you have kidney concerns.'},
      {id:'vitamin-d', name:'Vitamin D', goals:['lean-bulk','cutting','conditioning','maintenance'], status:'published', updated:'2026-11-08', benefits:'Supports bone and muscle health, especially with low sun exposure.', commonUse:'The right amount differs from person to person. Follow the product label.', safety:'Dose matters. Get advice before taking high amounts.'},
      {id:'caffeine', name:'Caffeine', goals:['conditioning'], status:'draft', updated:'2026-11-06', benefits:'', commonUse:'', safety:''},
      {id:'omega-3', name:'Omega-3', goals:['lean-bulk','cutting','conditioning','maintenance'], status:'published', updated:'2026-11-02', benefits:'Found in oily fish. Some people use it to top up their intake.', commonUse:'Follow the product label.', safety:'Ask a doctor first if you take blood thinners or are pregnant.'},
      {id:'magnesium', name:'Magnesium', goals:['maintenance'], status:'draft', updated:'2026-10-30', benefits:'', commonUse:'', safety:''}
    ],
    // 11c / 11i / 11j. Posts that were reported (a snapshot, so the admin still sees them if the author edits or deletes the original).
    // status: 'visible' | 'removed'. Community reports add rows here too (see reportPost in services/community.service.js).
    reportedPosts:[
      {id:'rp1', authorId:'u20', author:'Jordan P.', when:'2 hours ago', topic:'Nutrition', text:'Check out my link for cheap protein, 50% off today only! Message me for the discount code.', image:{src:'', alt:'Attached photo'}, status:'visible'},
      {id:'rp2', authorId:'u21', author:'Casey M.', when:'5 hours ago', topic:'Supplements', text:'You should take 3x the dose, it works way faster.', image:null, status:'visible'},
      {id:'rp3', authorId:'u22', author:'Riley T.', when:'1 day ago', topic:'Beginner strength', text:'Nobody wants to see someone like you at the gym.', image:null, status:'visible'},
      {id:'rp4', authorId:'u23', author:'Drew K.', when:'2 days ago', topic:'Community', text:'Does anyone know a good place to sell my old couch? Moving next week.', image:null, status:'visible'},
      {id:'rp5', authorId:'u24', author:'Pat R.', when:'1 day ago', topic:'Nutrition', text:'Message me for discounts on pills and powders.', image:null, status:'removed'},
      {id:'rp6', authorId:'u25', author:'Lee S.', when:'2 days ago', topic:'Nutrition', text:'I wrote about my favourite protein bars on my blog, link in my profile.', image:null, status:'visible'},
      {id:'rp7', authorId:'u26', author:'Mia T.', when:'3 days ago', topic:'Community', text:'You are too weak to be training here. Quit.', image:null, status:'removed'},
      {id:'rp8', authorId:'u27', author:'Dan C.', when:'5 days ago', topic:'Community', text:'Anyone want to join my book club on Sundays?', image:null, status:'visible'}
    ],
    // One row per report. target: 'post' | 'comment' (commentId + comment snapshot when it is a comment). reason: 'spam' | 'unsafe' | 'harassment' | 'other'.
    // status: 'open' | 'resolved'. decision (resolved only): 'removed' | 'dismissed' | 'restored'. Newest first: array order is display order.
    reports:[
      {id:'r1', postId:'rp1', target:'post', commentId:null, comment:null, reason:'spam', reporter:'Sam Lee', details:'This looks like an ad.', status:'open', decision:null, decidedBy:null, decidedOn:null},
      {id:'r2', postId:'rp2', target:'post', commentId:null, comment:null, reason:'unsafe', reporter:'Maria Santos', details:'Telling people to triple a dose is not safe.', status:'open', decision:null, decidedBy:null, decidedOn:null},
      {id:'r3', postId:'rp3', target:'post', commentId:null, comment:null, reason:'harassment', reporter:'Taylor Chen', details:'', status:'open', decision:null, decidedBy:null, decidedOn:null},
      {id:'r4', postId:'rp4', target:'post', commentId:null, comment:null, reason:'other', reporter:'Jamie Rivera', details:'Off topic.', status:'open', decision:null, decidedBy:null, decidedOn:null},
      {id:'r5', postId:'rp5', target:'post', commentId:null, comment:null, reason:'spam', reporter:'Ken Villanueva', details:'', status:'resolved', decision:'removed', decidedBy:'Gym Bai Admin', decidedOn:'2026-11-20'},
      {id:'r6', postId:'rp6', target:'post', commentId:null, comment:null, reason:'spam', reporter:'Sam Lee', details:'', status:'resolved', decision:'dismissed', decidedBy:'Gym Bai Admin', decidedOn:'2026-11-19'},
      {id:'r7', postId:'rp7', target:'post', commentId:null, comment:null, reason:'harassment', reporter:'Priya Nair', details:'', status:'resolved', decision:'removed', decidedBy:'Gym Bai Admin', decidedOn:'2026-11-18'},
      {id:'r8', postId:'rp8', target:'post', commentId:null, comment:null, reason:'other', reporter:'Marcus Reyes', details:'', status:'resolved', decision:'dismissed', decidedBy:'Gym Bai Admin', decidedOn:'2026-11-16'}
    ]
  },
  supplements:[],exercises:[],posts:[],users:[],reports:[]
};

// ---------------------------------------------------------------- member profile records (added for the member profile view)
// One record per member u1-u5 with the fields the profile view needs. avatar, bio and trainingSince are read from the existing
// MOCK.profile.details (u1) and MOCK.community.people (u2-u5), so there is still ONE copy of each value (trainingSince = their `since`).
// coverBg: a banner preset name (see COVER_PRESETS in services/profile.service.js) or an image URL.
// followingIds: edit this. followerIds is worked out from it just below, so the two lists can never disagree.
// TODO: backend: GET /community/authors/:authorId/profile sends all of this; follower and following lists come from the follow table.
{
  const people = MOCK.community.people;
  const own = MOCK.profile.details;
  const fromPeople = (id) => ({id, name: people[id].name, avatar: people[id].avatar, bio: people[id].bio, trainingSince: people[id].since});
  const records = {
    u1: {id: 'u1', name: MOCK.profile.name, avatar: own.avatar, bio: own.bio, trainingSince: own.since, coverBg: 'crimson-glow', followingIds: [...MOCK.community.following]},
    u2: {...fromPeople('u2'), coverBg: 'ember', followingIds: ['u1', 'u3', 'u4']},
    u3: {...fromPeople('u3'), coverBg: 'night', followingIds: ['u1', 'u2', 'u5']},
    u4: {...fromPeople('u4'), coverBg: 'steel-red', followingIds: ['u1', 'u5']},
    u5: {...fromPeople('u5'), coverBg: 'ember', followingIds: ['u3']},
  };
  for (const r of Object.values(records)) r.followerIds = Object.values(records).filter((o) => o.followingIds.includes(r.id)).map((o) => o.id);
  MOCK.memberProfiles = records;
}