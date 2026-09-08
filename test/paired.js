/* Paired comparison: same puzzles, same order, differing only in how the
 * weights are set. Pairing removes puzzle difficulty from the comparison,
 * which is what makes a 0.03 difference readable at all. */
const fs=require("fs"), path=require("path"), root=path.join(__dirname,"..");
const pat=(g,a)=>{const m=[0,0,0,0,0],u={};for(let i=0;i<5;i++){if(g[i]===a[i])m[i]=2;else u[a[i]]=(u[a[i]]||0)+1;}
 for(let i=0;i<5;i++)if(!m[i]&&u[g[i]]>0){m[i]=1;u[g[i]]--;}return m.map(x=>"xyg"[x]).join("");};
globalThis.window=globalThis;
require(path.join(root,"extension/words.js"));
require(path.join(root,"extension/solver.js"));
const S=globalThis.WordleSolver;
const hist=fs.readFileSync(path.join(root,"data/used.txt"),"utf8").trim().split("\n").map(l=>l.split(" "));
const N=parseInt(process.argv[2]||"500",10), start=hist.length-N;
const PENALTY=7;   // an unsolved game counts as 7 guesses

function play(ans){
  const rows=[];
  for(let t=0;t<6;t++){
    const r=S.nextGuess(rows); if(r.error) return PENALTY;
    const p=pat(r.word,ans); rows.push({word:r.word,pattern:p});
    if(p==="ggggg") return rows.length;
  }
  return PENALTY;
}
function run(setup){
  const out=[];
  for(let i=start;i<hist.length;i++){
    const [date,ans]=hist[i];
    setup(hist.slice(0,i).map(h=>h[1]));
    globalThis.WORDLE_SEED=parseInt(date.replace(/-/g,""),10);
    out.push(play(ans));
  }
  return out;
}
const sharpen=(w,a)=>({used:Math.pow(w.used,a),curated:Math.pow(w.curated,a),
                       common:Math.pow(w.common,a),other:Math.pow(w.other,a)});

const arms={
  "frozen (all-time)": (past)=>S.setUsed(past),
  "adaptive w=200":    (past)=>S.learn(past,200),
  "adaptive w=200 ^1.3":(past)=>{const w=S.calibrate(past,200);S.setUsed(past,sharpen(w,1.3));},
  "adaptive w=200 ^1.6":(past)=>{const w=S.calibrate(past,200);S.setUsed(past,sharpen(w,1.6));},
  "adaptive w=400 ^1.6":(past)=>{const w=S.calibrate(past,400);S.setUsed(past,sharpen(w,1.6));},
};
const results={};
for(const [name,fn] of Object.entries(arms)) results[name]=run(fn);

const mean=(a)=>a.reduce((x,y)=>x+y,0)/a.length;
const base=results["frozen (all-time)"];
console.log(`paired comparison over ${N} real puzzles (unsolved counts as ${PENALTY})\n`);
console.log("arm                    mean   vs frozen   95% CI          fails");
for(const [name,arr] of Object.entries(results)){
  const d=arr.map((v,i)=>v-base[i]);
  const md=mean(d);
  const sd=Math.sqrt(d.reduce((s,x)=>s+(x-md)**2,0)/(d.length-1));
  const se=sd/Math.sqrt(d.length);
  const ci=`[${(md-1.96*se).toFixed(3)}, ${(md+1.96*se).toFixed(3)}]`;
  const fails=arr.filter(v=>v===PENALTY).length;
  console.log(name.padEnd(22), mean(arr).toFixed(3).padStart(6),
    (md>=0?"+":"")+md.toFixed(3), " ".repeat(3), ci.padEnd(17), fails);
}
