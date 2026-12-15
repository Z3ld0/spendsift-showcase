import { memo } from 'react'

// Original contour artwork for the SpendSift sight. It represents no monetary scale.
export const Signal = memo(function Signal(){
  return <svg className="signal" aria-hidden="true" viewBox="0 0 640 210" fill="none" preserveAspectRatio="xMaxYMid slice">
    <defs>
      <linearGradient id="red-thread" x1="0%" x2="100%" y1="0%" y2="0%">
        <stop stopColor="#820019" stopOpacity="0"/><stop offset=".22" stopColor="#da0027" stopOpacity=".62"/>
        <stop offset=".45" stopColor="#fc1237"/><stop offset=".67" stopColor="#ff7967"/>
        <stop offset=".85" stopColor="#f71534"/><stop offset="1" stopColor="#aa0024"/>
      </linearGradient>
      <radialGradient id="scan-aura"><stop stopColor="#ff484d" stopOpacity=".65"/><stop offset=".29" stopColor="#ee0028" stopOpacity=".32"/>
        <stop offset=".62" stopColor="#980028" stopOpacity=".17"/><stop offset="1" stopColor="#630842" stopOpacity="0"/></radialGradient>
      <pattern id="points" width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="0.9" cy="0.9" r=".85" fill="#bd7b83" opacity=".36"/></pattern>
      <linearGradient id="fade"><stop stopColor="white" stopOpacity="0"/><stop offset=".48" stopColor="white"/></linearGradient>
      <mask id="fade-left"><path d="M0 0H640V210H0Z" fill="url(#fade)"/></mask>
    </defs>
    <path fill="url(#points)" mask="url(#fade-left)" d="M0 0H640V210H0Z"/>
    <ellipse cx="445" cy="82" rx="232" ry="149" fill="url(#scan-aura)"/>
    <g stroke="url(#red-thread)">
      {Array.from({length:56},(_,i)=>{
        const t=i/55
        const curve=`M-5 ${143-45*t}
          C100 ${160-125*t} 134 ${31+143*t} 240 ${113+23*t}
          S373 ${70+118*t} 445 ${82-51*Math.sin(t*Math.PI)+71*t}
          S567 ${189-220*t} 681 ${48+94*t}`
        return <path key={i} d={curve} strokeWidth={i%9===0?1.15:.75} opacity={.85-.5*t}/>
      })}
    </g>
    <g transform="translate(445 82)">
      <circle r="98" stroke="#ff5b60" strokeWidth=".6" opacity=".32" strokeDasharray="2 5"/>
      <circle r="76" stroke="#ff7877" strokeWidth=".7" opacity=".45"/>
      <circle r="59" stroke="#ffb9ad" strokeDasharray=".7 6.165" strokeWidth="4" opacity=".65"/>
      <circle r="36" stroke="#ff9487" strokeWidth=".9" opacity=".8"/>
      <path d="M-130 0H-15M15 0H142M0 -92V-15M0 15V125" stroke="#ff8870" strokeWidth=".75" opacity=".65"/>
      <path d="M-81 0h10m142 0h10M0-81v10M0 71v10" stroke="#ffb9a8" strokeWidth="2"/>
      <circle r="17" fill="#fd0d25" opacity=".45"/><circle r="12" stroke="#ffddca"/>
      <circle r="6" fill="#fff6e9"/>
    </g>
  </svg>
})
