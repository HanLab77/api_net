// 차시별 학습 내용
// - concept: 강의 설명(마크다운)  - mission: 실습 미션(마크다운)
// - concepts: 이 차시에서 새로 배우는 문법 (AI 튜터가 아직 배우지 않은 문법을 쓰지 않도록 누적해서 전달)
// - tests: 채점용 입력(stdin)과 기대 출력(expected). input()의 안내 문구는 채점 시 출력하지 않습니다.
// - xp: 미션을 처음 통과했을 때 받는 경험치,  minutes: 예상 학습 시간

export const COURSE = {
  title: '파이썬 기초',
  subtitle: '고등학교 정보 · 프로그래밍',
}

export const UNITS = [
  { id: 'basics', title: '출력과 변수', tone: 'indigo', icon: 'pencil' },
  { id: 'branch', title: '조건문', tone: 'purple', icon: 'compass' },
  { id: 'loop', title: '반복문', tone: 'cyan', icon: 'rotate' },
  { id: 'struct', title: '리스트와 함수', tone: 'orange', icon: 'gem' },
]

export const LESSONS = [
  {
    id: 'print',
    unit: 'basics',
    xp: 100,
    minutes: 10,
    title: 'print로 출력하기',
    goal: 'print() 함수로 문자열과 숫자를 화면에 출력할 수 있다.',
    concepts: ['print()', '문자열("...")', '정수와 실수', '주석(#)'],
    concept: `
\`print()\`는 괄호 안의 값을 화면에 출력하는 함수입니다.
문자열은 큰따옴표(\`"\`)나 작은따옴표(\`'\`)로 감쌉니다.

\`\`\`python
print("안녕!")      # 안녕!
print(3 + 4)        # 7
\`\`\`
`,
    mission: `아래 **출력 예시**와 똑같이 두 줄을 출력하세요.`,
    starter: `# 아래에 코드를 작성하세요\nprint("Hello")\n`,
    tests: [{ stdin: '', expected: 'Hello, Python!\n파이썬 공부 1일차' }],
  },
  {
    id: 'variables',
    unit: 'basics',
    xp: 100,
    minutes: 15,
    title: '변수와 산술 연산',
    goal: '변수에 값을 저장하고 산술 연산자로 계산할 수 있다.',
    concepts: ['변수와 대입(=)', '+ - * /', '몫(//)과 나머지(%)'],
    concept: `
변수는 값을 담아 두는 이름표입니다. \`a = 17\`처럼 \`=\`로 값을 넣습니다.

| 연산자 | 의미 | 예 |
| --- | --- | --- |
| \`//\` | 몫 | \`7 // 2\` → 3 |
| \`%\` | 나머지 | \`7 % 2\` → 1 |
`,
    mission: `변수 \`a\`에 17, \`b\`에 5를 저장한 뒤, 두 수의 **합, 차, 곱, 몫, 나머지**를 한 줄에 하나씩 출력하세요.`,
    starter: `a = 17\nb = 5\n\n# 합, 차, 곱, 몫, 나머지를 차례대로 출력하세요\n`,
    tests: [{ stdin: '', expected: '22\n12\n85\n3\n2' }],
  },
  {
    id: 'input',
    unit: 'basics',
    xp: 120,
    minutes: 15,
    title: '입력과 형 변환',
    goal: 'input()으로 값을 입력받고 int()로 정수로 바꿀 수 있다.',
    concepts: ['input()', 'int()', 'str()'],
    concept: `
\`input()\`으로 입력받은 값은 항상 **문자열**입니다.
숫자로 계산하려면 \`int()\`로 정수로 바꿔야 합니다.

> 오른쪽 아래 **입력값** 칸에 한 줄에 하나씩 값을 적고 실행하세요.
`,
    mission: `정수 두 개를 한 줄에 하나씩 입력받아 **두 수의 합**을 출력하세요.`,
    starter: `a = input()\nb = input()\n\n# 두 수의 합을 출력하세요\nprint(a + b)\n`,
    tests: [
      { stdin: '3\n5', expected: '8' },
      { stdin: '10\n-4', expected: '6' },
      { stdin: '120\n80', expected: '200' },
    ],
  },
  {
    id: 'if',
    unit: 'branch',
    xp: 120,
    minutes: 15,
    title: '조건문 if-else',
    goal: 'if-else 문으로 조건에 따라 다른 명령을 실행할 수 있다.',
    concepts: ['if / else', '비교 연산자(== != < > <= >=)', '들여쓰기'],
    concept: `
\`if\` 뒤의 조건이 참이면 아래의 **들여쓴 코드**를 실행하고, 거짓이면 \`else\` 쪽을 실행합니다.

\`\`\`python
if 조건:
    참일 때 실행
else:
    거짓일 때 실행
\`\`\`
`,
    mission: `정수 하나를 입력받아 짝수이면 \`짝수\`, 홀수이면 \`홀수\`를 출력하세요.`,
    starter: `n = int(input())\n\n# 짝수/홀수를 판별하세요\n`,
    tests: [
      { stdin: '4', expected: '짝수' },
      { stdin: '7', expected: '홀수' },
      { stdin: '0', expected: '짝수' },
    ],
  },
  {
    id: 'elif',
    unit: 'branch',
    xp: 140,
    minutes: 20,
    title: '여러 갈래 조건 elif',
    goal: 'if-elif-else 문으로 세 가지 이상의 경우를 나눌 수 있다.',
    concepts: ['elif'],
    concept: `
조건이 여러 개일 때는 \`elif\`를 사용합니다. 위에서부터 차례로 검사해서 **처음으로 참인 곳 하나만** 실행합니다.

| 점수 | 등급 |
| --- | --- |
| 90 이상 | A |
| 80 이상 | B |
| 70 이상 | C |
| 그 외 | F |
`,
    mission: `점수(0~100)를 입력받아 아래 강의 설명의 표에 맞는 **등급**을 출력하세요.`,
    starter: `score = int(input())\n\n# 등급을 출력하세요\n`,
    tests: [
      { stdin: '95', expected: 'A' },
      { stdin: '80', expected: 'B' },
      { stdin: '72', expected: 'C' },
      { stdin: '50', expected: 'F' },
    ],
  },
  {
    id: 'for',
    unit: 'loop',
    xp: 140,
    minutes: 20,
    title: '반복문 for와 range',
    goal: 'for 문과 range()로 정해진 횟수만큼 반복할 수 있다.',
    concepts: ['for 반복문', 'range()', '누적 합(+=)'],
    concept: `
\`range(1, n + 1)\`은 1부터 **n까지**의 수를 차례로 만듭니다. (끝 값은 포함되지 않아요!)

\`\`\`python
for i in range(1, 4):
    print(i)   # 1, 2, 3
\`\`\`
`,
    mission: `정수 n을 입력받아 **1부터 n까지의 합**을 출력하세요.`,
    starter: `n = int(input())\ntotal = 0\n\n# 1부터 n까지 더하세요\n\nprint(total)\n`,
    tests: [
      { stdin: '10', expected: '55' },
      { stdin: '1', expected: '1' },
      { stdin: '100', expected: '5050' },
    ],
  },
  {
    id: 'while',
    unit: 'loop',
    xp: 160,
    minutes: 20,
    title: '반복문 while',
    goal: 'while 문으로 조건이 참인 동안 반복할 수 있다.',
    concepts: ['while 반복문', '-= 연산자'],
    concept: `
\`while\`은 조건이 **참인 동안** 계속 반복합니다.
조건이 언젠가 거짓이 되도록 값을 바꿔 주지 않으면 끝나지 않는 **무한 반복**이 됩니다.
`,
    mission: `정수 n을 입력받아 n부터 1까지 한 줄에 하나씩 출력한 뒤, 마지막에 \`발사!\`를 출력하세요.`,
    starter: `n = int(input())\n\n# 카운트다운을 출력하세요\n`,
    tests: [
      { stdin: '3', expected: '3\n2\n1\n발사!' },
      { stdin: '1', expected: '1\n발사!' },
      { stdin: '5', expected: '5\n4\n3\n2\n1\n발사!' },
    ],
  },
  {
    id: 'list',
    unit: 'struct',
    xp: 160,
    minutes: 25,
    title: '리스트 다루기',
    goal: '리스트에 여러 값을 저장하고 합계·최댓값·최솟값을 구할 수 있다.',
    concepts: ['리스트([])', 'split()', 'append()', 'len() sum() max() min()', 'round()'],
    concept: `
\`input().split()\`은 공백으로 구분된 입력을 나눠 **문자열 리스트**로 만듭니다.
각 값을 \`int()\`로 바꿔 새 리스트에 \`append()\` 해 보세요.
`,
    mission: `다섯 명의 점수가 공백으로 구분되어 한 줄로 입력됩니다.
**최고 점수, 최저 점수, 평균**(소수 첫째 자리까지 반올림)을 출력 예시와 같은 형식으로 출력하세요.`,
    starter: `words = input().split()\nscores = []\n\n# words의 값을 정수로 바꿔 scores에 추가하세요\n\n`,
    tests: [
      { stdin: '80 95 60 72 88', expected: '최고: 95\n최저: 60\n평균: 79.0' },
      { stdin: '100 100 90 90 95', expected: '최고: 100\n최저: 90\n평균: 95.0' },
      { stdin: '55 61 70 48 93', expected: '최고: 93\n최저: 48\n평균: 65.4' },
    ],
  },
  {
    id: 'function',
    unit: 'struct',
    xp: 200,
    minutes: 25,
    title: '함수 만들기',
    goal: 'def로 함수를 정의하고 return으로 값을 돌려줄 수 있다.',
    concepts: ['def 함수 정의', '매개변수', 'return'],
    concept: `
함수는 자주 쓰는 코드를 묶어 이름을 붙인 것입니다.

\`\`\`python
def add(x, y):
    return x + y
\`\`\`
`,
    mission: `두 수 중 더 큰 수를 돌려주는 함수 \`bigger(x, y)\`를 만드세요.
정수 두 개를 한 줄에 하나씩 입력받아 \`bigger()\`의 결과를 출력하세요. (\`max()\` 함수는 사용하지 마세요.)`,
    starter: `def bigger(x, y):\n    # 더 큰 수를 return 하세요\n    pass\n\n\na = int(input())\nb = int(input())\nprint(bigger(a, b))\n`,
    tests: [
      { stdin: '3\n9', expected: '9' },
      { stdin: '-2\n-7', expected: '-2' },
      { stdin: '5\n5', expected: '5' },
    ],
  },
]

/** index번째 차시까지 배운 문법 목록 */
export function learnedConcepts(index) {
  return LESSONS.slice(0, index + 1).flatMap((lesson) => lesson.concepts)
}

export const unitOf = (lesson) => UNITS.find((u) => u.id === lesson.unit)
export const lessonsOfUnit = (unitId) => LESSONS.filter((l) => l.unit === unitId)
