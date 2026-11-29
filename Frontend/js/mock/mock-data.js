export const MOCK={
  user:{name:'Alex Morgan',email:'alex.morgan@example.com',role:'user'},
  // Demo accounts for the auth screens (UI only). TODO: backend - remove once real auth exists.
  // Returning user: alex.morgan@example.com / Password1  (assessment done -> dashboard)
  accounts:[{name:'Alex Morgan',email:'alex.morgan@example.com',password:'Password1',role:'user',assessmentDone:true}],
  targets:{bmr:1724,tdee:2371,calories:2570,protein:140,carbs:345,fat:70},
  week:[{day:'Mon',type:'Push Day',status:'done'},{day:'Tue',type:'Rest'},{day:'Wed',type:'Pull Day'},{day:'Thu',type:'Rest'},{day:'Fri',type:'Leg Day'},{day:'Sat',type:'Rest'},{day:'Sun',type:'Rest'}],
  supplements:[],exercises:[],posts:[],users:[],reports:[]
};