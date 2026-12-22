package store

import (
	"context"
	"errors"
	"testing"
)

func open(t *testing.T) *Store {
	t.Helper()
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

func TestAddAndList(t *testing.T) {
	s := open(t)
	ctx := context.Background()
	if _, err := s.Add(ctx, "write the report"); err != nil {
		t.Fatal(err)
	}
	tasks, err := s.List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(tasks) != 1 || tasks[0].Title != "write the report" || tasks[0].Done {
		t.Fatalf("unexpected tasks: %+v", tasks)
	}
}

func TestCompleteMissingTask(t *testing.T) {
	s := open(t)
	if err := s.Complete(context.Background(), 42); !errors.Is(err, ErrNotFound) {
		t.Fatalf("want ErrNotFound, got %v", err)
	}
}

func TestComplete(t *testing.T) {
	s := open(t)
	ctx := context.Background()
	task, _ := s.Add(ctx, "ship it")
	if err := s.Complete(ctx, task.ID); err != nil {
		t.Fatal(err)
	}
	tasks, _ := s.List(ctx)
	if !tasks[0].Done {
		t.Fatal("task should be done")
	}
}
