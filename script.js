
const textarea = document.getElementById('writingArea');
const highlightLayer = document.getElementById('highlightLayer');
const submitBtn = document.getElementById('submitBtn');

let debounceTimer;
let firstErrorOffset = null;
let firstErrorLength = null;

textarea.addEventListener('input', () => {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    checkText(textarea.value);
  }, 500);

  syncScroll();
});

textarea.addEventListener('scroll', syncScroll);

function syncScroll() {
  highlightLayer.scrollTop = textarea.scrollTop;
  highlightLayer.scrollLeft = textarea.scrollLeft;
}

textarea.addEventListener('keydown', (e) => {
  if (firstErrorOffset !== null) {
    const caretPos = textarea.selectionStart;

    const allowedKeys = [
      'Backspace', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
      'Delete', 'Tab', 'Home', 'End'
    ];

    if (allowedKeys.includes(e.key)) {
      return; // Allow navigation and editing keys always
    }

    if (caretPos >= firstErrorOffset) {
      // Block typing beyond the first error offset
      e.preventDefault();
    }
  }
});

// Escape HTML special characters for safe innerHTML rendering
function escapeHtml(text) {
  return text.replace(/&/g, "&amp;")
             .replace(/</g, "&lt;")
             .replace(/>/g, "&gt;")
             .replace(/\n/g, "<br>");
}

// Heuristic to detect comma splices.
// This is a simplified approach and may have false positives/negatives.
function findCommaSplices(text) {
  let matches = [];
  // Common verbs to look for (simple heuristic for clause presence)
  const verbRegex = /\b(is|are|was|were|be|being|been|has|have|had|do|does|did|say|says|said|go|goes|went|run|runs|ran|think|thinks|thought|see|sees|saw|look|looks|looked|feel|feels|felt|work|works|worked|call|calls|called)\b/i;
  
  // Regex to find comma followed by space and then potential start of new clause
  // We look for a comma, then optional space, then check if both sides have verbs.
  const commaRegex = /,(\s*)/g;
  let commaMatch;

  while ((commaMatch = commaRegex.exec(text)) !== null) {
    const commaIndex = commaMatch.index;
    
    // Attempt to define segments before and after the comma
    // Looking back/forward up to a sentence boundary or maxChars
    const maxChars = 80; // Limit the segment size to avoid checking entire document
    
    // Segment before comma: look for previous sentence end or start of text
    let segmentBeforeStart = text.lastIndexOf('.', commaIndex - 1);
    if (segmentBeforeStart === -1) segmentBeforeStart = text.lastIndexOf('!', commaIndex - 1);
    if (segmentBeforeStart === -1) segmentBeforeStart = text.lastIndexOf('?', commaIndex - 1);
    if (segmentBeforeStart === -1) segmentBeforeStart = 0;
    
    const segmentBefore = text.substring(segmentBeforeStart, commaIndex).trim();

    // Segment after comma: look for next sentence end or end of text
    let segmentAfterEnd = text.indexOf('.', commaIndex + 1);
    if (segmentAfterEnd === -1) segmentAfterEnd = text.indexOf('!', commaIndex + 1);
    if (segmentAfterEnd === -1) segmentAfterEnd = text.indexOf('?', commaIndex + 1);
    if (segmentAfterEnd === -1) segmentAfterEnd = text.length;

    const segmentAfter = text.substring(commaIndex + commaMatch[0].length, segmentAfterEnd).trim();
    
    // Heuristic: if both segments contain a verb, flag as potential comma splice
    // We only flag the comma itself for highlighting.
    if (verbRegex.test(segmentBefore) && verbRegex.test(segmentAfter)) {
      matches.push({
        offset: commaIndex,
        length: 1, // Just highlight the comma
        message: "Potential comma splice: Two independent clauses joined only by a comma."
      });
    }
  }
  return matches;
}

// Heuristic to find other common punctuation issues
function findOtherPunctuationIssues(text) {
  let matches = [];

  // 1. Missing space after punctuation (e.g., "word,word")
  const missingSpaceRegex = /([.,!?;])([a-zA-Z0-9])/g;
  let match;
  while ((match = missingSpaceRegex.exec(text)) !== null) {
    matches.push({
      offset: match.index + 1, // Highlight the character after punctuation
      length: 1,
      message: "Missing space after punctuation."
    });
  }

  // 2. Repeated punctuation (e.g., "word,,word" or "word..word")
  const repeatedPunctuationRegex = /([.,!?;])\1+/g;
  while ((match = repeatedPunctuationRegex.exec(text)) !== null) {
    matches.push({
      offset: match.index,
      length: match[0].length,
      message: "Repeated punctuation."
    });
  }

  // 3. Space before punctuation (e.g., "word ," or "word .")
  const spaceBeforePunctuationRegex = /\s([.,!?;])/g;
  while ((match = spaceBeforePunctuationRegex.exec(text)) !== null) {
    matches.push({
      offset: match.index, // Highlight the space before punctuation
      length: 1,
      message: "Space before punctuation."
    });
  }

  return matches;
}


async function checkText(text) {
  if (!text.trim()) {
    submitBtn.disabled = true;
    textarea.classList.remove('error');
    highlightLayer.innerHTML = escapeHtml(text);
    firstErrorOffset = null;
    firstErrorLength = null;
    return;
  }

  try {
    const response = await fetch('https://api.languagetool.org/v2/check', {
      method: 'POST',
      headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({
        text: text,
        language: 'en-US',
        enabledCategories: 'PUNCTUATION,GRAMMAR,TYPOGRAPHY,COMMONS' // Ensure punctuation checking
      })
    });

    const data = await response.json();

    // LanguageTool matches
    const ltMatches = data.matches;

    // Heuristic matches
    const heuristicCommaSplices = findCommaSplices(text);
    const otherPunctuationIssues = findOtherPunctuationIssues(text);

    // Combine all matches: LT, heuristic comma splices, and other heuristic punctuation
    const allMatches = ltMatches
      .concat(heuristicCommaSplices)
      .concat(otherPunctuationIssues);

    if (allMatches.length > 0) {
      submitBtn.disabled = true;
      textarea.classList.add('error');

      // Determine earliest error offset to block typing beyond
      const firstMatch = allMatches.reduce((prev, curr) =>
        curr.offset < prev.offset ? curr : prev
      , allMatches[0]); // Ensure there's a default initial value if allMatches could be empty (it won't be here)

      firstErrorOffset = firstMatch.offset;
      firstErrorLength = firstMatch.length;

      // Underline all detected errors
      highlightLayer.innerHTML = underlineErrors(text, allMatches);
    } else {
      // No errors found: enable submit and clear styling
      submitBtn.disabled = false;
      textarea.classList.remove('error');
      firstErrorOffset = null;
      firstErrorLength = null;
      highlightLayer.innerHTML = escapeHtml(text);
    }

  } catch (err) {
    console.error('Error during text check:', err);
    highlightLayer.innerHTML = escapeHtml(text);
    textarea.classList.remove('error');
    firstErrorOffset = null;
    firstErrorLength = null;
    submitBtn.disabled = true;  // Disable to be safe on API error
  }
}

// Wrap errors in <span> style with red underline and tooltip
function underlineErrors(text, matches) {
  let result = '';
  let lastIndex = 0;

  // Sort matches by offset ascending to ensure correct slicing
  const sortedMatches = matches.slice().sort((a, b) => {
    // Primary sort by offset
    if (a.offset !== b.offset) {
      return a.offset - b.offset;
    }
    // Secondary sort by length for overlaps (longer matches first)
    return b.length - a.length;
  });

  // Filter out overlapping matches. If a match is fully contained within a previous one, ignore it.
  const uniqueMatches = [];
  let lastProcessedEnd = -1;
  for (const match of sortedMatches) {
      if (match.offset >= lastProcessedEnd) {
          uniqueMatches.push(match);
          lastProcessedEnd = match.offset + match.length;
      }
  }


  for (const match of uniqueMatches) {
    const start = match.offset;
    const end = start + match.length;

    // Append text leading up to error
    result += escapeHtml(text.slice(lastIndex, start));

    // Append underlined error text with message tooltip
    result += `<span style="text-decoration: underline red; color: black; font-weight: bold; cursor: help;" title="${escapeHtml(match.message)}">${escapeHtml(text.slice(start, end))}</span>`;

    lastIndex = end;
  }

  // Append text after last error
  result += escapeHtml(text.slice(lastIndex));

  return result;
}
