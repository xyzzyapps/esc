// Mixed real-world JavaScript: some constructs are modeled, some are not.

function add(a, b) {
  return a + b;
}

class Counter {
  constructor() {
    this.count = 0;
  }
  bump() {
    this.count = this.count + 1;
    return this.count;
  }
}

async function load(url) {
  try {
    const res = await fetch(url);
    return await res.json();
  } catch (e) {
    return null;
  }
}

const squares = [1, 2, 3].map((x) => x * x);
