// 2026-12-10 사용자 요청("그룹 탭에 로컬 AI만 써"): 크롬 작업 탭 그룹 이름은 항상 "로컬 AI". 색만 작업 종류에 따라 다르게 둡니다.
export function browserTaskLabel(request=''){
  const text=String(request);
  const label=(title,color)=>({title:'로컬 AI',color});
  if(/사진|이미지|photo|image/i.test(text)){
    const subject=/토끼|rabbit/i.test(text)?'토끼 ':/고양이|cat photo/i.test(text)?'고양이 ':/강아지|개 사진|dog photo/i.test(text)?'강아지 ':'';
    return label(subject+'사진 '+(/비교|compare/i.test(text)?'비교':'찾기'),'orange');
  }
  if(/캘린더|달력|calendar/i.test(text))return label('캘린더 확인','purple');
  if(/메일|gmail/i.test(text))return label('메일 확인','blue');
  if(/유튜브|youtube/i.test(text))return label('유튜브 확인','red');
  if(/로그인|log[ -]?in|sign[ -]?in/i.test(text))return label('로그인 확인','yellow');
  if(/비교|가격|compare/i.test(text))return label('자료 비교','cyan');
  if(/검색|조사|찾|search/i.test(text))return label('자료 찾기','cyan');
  return label('웹 작업','blue');
}
