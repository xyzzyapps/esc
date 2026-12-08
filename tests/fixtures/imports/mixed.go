package main

import "fmt"

type Point struct {
	X int
	Y int
}

func add(a int, b int) int {
	return a + b
}

func main() {
	ch := make(chan int)
	go func() {
		ch <- 1
	}()
	p := Point{X: 1, Y: 2}
	defer fmt.Println(p.X)
	fmt.Println(<-ch)
}
