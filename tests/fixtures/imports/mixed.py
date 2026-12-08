# Mixed real-world Python: some constructs are modeled, some are not.

def add(a, b):
    return a + b


class Counter:
    def __init__(self):
        self.count = 0

    def bump(self):
        self.count = self.count + 1
        return self.count


def risky(items):
    total = 0
    for item in items:
        total = total + item
    squares = [x * x for x in items]
    first = items[0:2]
    try:
        with open("data.txt") as fh:
            total = total + len(fh.read())
    except OSError:
        total = 0
    return total
