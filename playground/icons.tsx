export type IconName='surface'|'group'|'dwell'|'periphery'|'relation'|'layout'|'pointer'|'camera'|'guide'|'sliders'|'pause'|'play'|'down'|'arrow'|'code'|'scope'|'wave'|'restart'|'close'|'check'|'record'|'expand'|'copy'|'flask'
const paths:Record<IconName,React.ReactNode>={
 surface:<><path d="m2 10 8-4 8 4-8 4zM2 13l8 4 8-4M2 7l8-4 8 4"/></>,
 group:<><rect x="2.5" y="3" width="6" height="6" rx="1"/><rect x="11.5" y="3" width="6" height="6" rx="1"/><rect x="2.5" y="12" width="6" height="5" rx="1"/><rect x="11.5" y="12" width="6" height="5" rx="1"/></>,
 dwell:<><circle cx="10" cy="11" r="6.3"/><path d="M8 1.8h4M10 7v4l3 1"/></>,
 periphery:<><circle cx="10" cy="10" r="3"/><path d="M4.4 4.4a8 8 0 010 11.2m11.2-11.2a8 8 0 000 11.2"/></>,
 relation:<><circle cx="4.5" cy="14.5" r="2.4"/><circle cx="15.5" cy="5.5" r="2.4"/><path d="M5 12c0-7 10 1 10-4"/></>,
 layout:<><rect x="2.5" y="3" width="15" height="14" rx="1.5"/><path d="M7 3v14m6-14v14"/></>,
 pointer:<path d="m4 2 12 10-6 .5-3 5z"/>,
 camera:<><rect x="2" y="5" width="11" height="10" rx="2"/><path d="m13 8 5-3v10l-5-3"/></>,
 guide:<><path d="M10 5v12M2 3q4-1 8 2 4-3 8-2v12q-4-1-8 2-4-3-8-2z"/></>,
 sliders:<><path d="M3 5h5m4 0h5M3 10h8m4 0h2M3 15h2m4 0h8"/><circle cx="10" cy="5" r="1.6"/><circle cx="13" cy="10" r="1.6"/><circle cx="7" cy="15" r="1.6"/></>,
 pause:<><path d="M7 4v12M13 4v12" strokeWidth="2.6"/></>,play:<path d="m5 3 11 7-11 7z"/>,
 down:<path d="m5 8 5 5 5-5"/>,arrow:<path d="M3 10h13m-5-5 5 5-5 5"/>,
 code:<><path d="m6 5-5 5 5 5m8-10 5 5-5 5M12 3 8 17"/></>,
 scope:<><circle cx="10" cy="10" r="6"/><path d="M10 1v5m0 8v5M1 10h5m8 0h5"/></>,
 wave:<path d="M1 11h3l2-6 3 11 3-14 3 10 2-3 2 2"/>,restart:<><path d="M3 9a7 7 0 1 1 1 6M3 3v6h6"/></>,
 close:<path d="m4 4 12 12M4 16 16 4"/>,check:<path d="m3 10 4 4 10-10"/>,
 record:<circle cx="10" cy="10" r="5" fill="currentColor"/>,expand:<path d="M3 8V3h5m4 0h5v5M3 12v5h5m9-5v5h-5"/>,
 copy:<><rect x="7" y="7" width="10" height="11" rx="2"/><path d="M13 7V2H2v11h5"/></>,
 flask:<><path d="M7 2h6m-5 0v6l-5 8q-.5 2 2 2h10q2.5 0 2-2l-5-8V2M6 12h8"/></>
}
export function Icon({name,size=18}:{name:IconName;size?:number}){
 return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>
}
export function Mark(){return <svg aria-hidden="true" viewBox="0 0 38 28" width="38" height="28" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M2 14Q19-8 36 14Q19 36 2 14Z"/><path d="M7 14Q19-4 31 14Q19 32 7 14Z"/><path d="M12 14Q19 1 26 14Q19 27 12 14Z"/><circle cx="19" cy="14" r="2.7" fill="currentColor"/></svg>}
