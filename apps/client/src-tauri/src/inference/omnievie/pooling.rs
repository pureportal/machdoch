pub(crate) const BUDGET: usize = 128;
const IMAGE_POSITION_WEIGHT: f32 = 0.10;
const TEXT_POSITION_WEIGHT: f32 = 0.10;
const MERGE_TIME_WEIGHT: f32 = 0.03;

pub(crate) type Vectors = Vec<Vec<f32>>;

fn unit(vector: &[f32]) -> Vec<f32> {
    let norm = vector.iter().map(|value| value * value).sum::<f32>().sqrt().max(1e-8);
    vector.iter().map(|value| value / norm).collect()
}

fn units(vectors: &[Vec<f32>]) -> Vectors {
    vectors.iter().map(|vector| unit(vector)).collect()
}

fn blend(values: &[Vec<f32>], codes: &[(f32, Vectors)]) -> Vectors {
    let kept = 1.0 - codes.iter().map(|(weight, _)| weight).sum::<f32>();
    values
        .iter()
        .enumerate()
        .map(|(row, value)| {
            let mut mixed: Vec<f32> = unit(value).iter().map(|component| kept * component).collect();
            for (weight, code) in codes {
                for (target, component) in mixed.iter_mut().zip(&code[row]) {
                    *target += weight * component;
                }
            }
            unit(&mixed)
        })
        .collect()
}

fn sinusoidal_2d(positions: &[(f32, f32)], width: usize) -> Vectors {
    let quarter = (width / 4).max(1);
    let step = -(10_000f32).ln() / (quarter.max(2) - 1) as f32;
    let frequencies: Vec<f32> = (0..quarter).map(|index| (index as f32 * step).exp()).collect();
    positions
        .iter()
        .map(|(x, y)| {
            let mut code = Vec::with_capacity(width);
            code.extend(frequencies.iter().map(|frequency| (x / frequency).sin()));
            code.extend(frequencies.iter().map(|frequency| (x / frequency).cos()));
            code.extend(frequencies.iter().map(|frequency| (y / frequency).sin()));
            code.extend(frequencies.iter().map(|frequency| (y / frequency).cos()));
            code.resize(width, 0.0);
            unit(&code)
        })
        .collect()
}

fn sinusoidal_time(times: &[f32], width: usize) -> Vectors {
    let half = (width / 2).max(1);
    let start = 0.25 * std::f32::consts::PI;
    let step = (std::f32::consts::PI - start) / (half.max(2) - 1) as f32;
    let frequencies: Vec<f32> = (0..half).map(|index| start + index as f32 * step).collect();
    times
        .iter()
        .map(|time| {
            let mut code: Vec<f32> = frequencies.iter().map(|frequency| (time * frequency).sin()).collect();
            code.extend(frequencies.iter().map(|frequency| (time * frequency).cos()));
            code.resize(width, 0.0);
            unit(&code)
        })
        .collect()
}

fn spread(count: usize) -> Vec<f32> {
    (0..count)
        .map(|index| index as f32 / (count.max(2) - 1) as f32)
        .collect()
}

fn ward_labels(points: &[Vec<f32>], clusters: usize) -> Vec<usize> {
    let count = points.len();
    let mut distance = vec![0f64; count * count];
    for first in 0..count {
        for second in first + 1..count {
            let value: f64 = points[first]
                .iter()
                .zip(&points[second])
                .map(|(a, b)| f64::from(a - b).powi(2))
                .sum();
            distance[first * count + second] = value;
            distance[second * count + first] = value;
        }
    }
    let mut size = vec![1usize; count];
    let mut active = vec![true; count];
    let mut merges: Vec<(f64, usize, usize)> = Vec::with_capacity(count - 1);
    let mut chain: Vec<usize> = Vec::new();
    for _ in 0..count - 1 {
        if chain.is_empty() {
            chain.push(active.iter().position(|alive| *alive).unwrap_or_default());
        }
        loop {
            let current = chain[chain.len() - 1];
            let previous = chain.len().checked_sub(2).map(|index| chain[index]);
            let mut best = previous.unwrap_or(usize::MAX);
            let mut best_distance = previous.map_or(f64::INFINITY, |index| distance[current * count + index]);
            for candidate in 0..count {
                if candidate == current || !active[candidate] {
                    continue;
                }
                let value = distance[current * count + candidate];
                if value < best_distance {
                    best_distance = value;
                    best = candidate;
                }
            }
            if Some(best) == previous {
                chain.truncate(chain.len() - 2);
                let (kept, removed) = (current.min(best), current.max(best));
                merges.push((best_distance, kept, removed));
                let (kept_size, removed_size) = (size[kept] as f64, size[removed] as f64);
                for other in 0..count {
                    if !active[other] || other == kept || other == removed {
                        continue;
                    }
                    let other_size = size[other] as f64;
                    let total = kept_size + removed_size + other_size;
                    let updated = ((other_size + kept_size) * distance[kept * count + other]
                        + (other_size + removed_size) * distance[removed * count + other]
                        - other_size * best_distance)
                        / total;
                    distance[kept * count + other] = updated;
                    distance[other * count + kept] = updated;
                }
                size[kept] += size[removed];
                active[removed] = false;
                break;
            }
            chain.push(best);
        }
    }
    let mut representative: Vec<usize> = (0..count).collect();
    let find = |parents: &mut Vec<usize>, mut node: usize| {
        while parents[node] != node {
            parents[node] = parents[parents[node]];
            node = parents[node];
        }
        node
    };
    merges.sort_by(|a, b| a.0.total_cmp(&b.0));
    for (_, kept, removed) in merges.iter().take(count - clusters) {
        let root_kept = find(&mut representative, *kept);
        let root_removed = find(&mut representative, *removed);
        representative[root_removed] = root_kept;
    }
    let mut labels = vec![usize::MAX; count];
    let mut next = 0;
    let mut roots: Vec<usize> = vec![usize::MAX; count];
    for point in 0..count {
        let root = find(&mut representative, point);
        if roots[root] == usize::MAX {
            roots[root] = next;
            next += 1;
        }
        labels[point] = roots[root];
    }
    labels
}

fn mean_pool(values: &[Vec<f32>], labels: &[usize]) -> Vectors {
    let clusters = labels.iter().max().map_or(0, |label| label + 1);
    let width = values.first().map_or(0, Vec::len);
    let mut sums = vec![vec![0f32; width]; clusters];
    let mut counts = vec![0usize; clusters];
    for (value, label) in values.iter().zip(labels) {
        counts[*label] += 1;
        for (target, component) in sums[*label].iter_mut().zip(value) {
            *target += component;
        }
    }
    sums.iter()
        .zip(&counts)
        .map(|(sum, count)| {
            let mean: Vec<f32> = sum.iter().map(|value| value / (*count).max(1) as f32).collect();
            unit(&mean)
        })
        .collect()
}

pub(crate) fn image(tokens: &[Vec<f32>], rows: usize, columns: usize) -> Vectors {
    if tokens.len() <= BUDGET {
        return units(tokens);
    }
    let positions: Vec<(f32, f32)> = spread(rows)
        .iter()
        .flat_map(|y| spread(columns).into_iter().map(move |x| (x, *y)))
        .collect();
    let width = tokens[0].len();
    let guide = blend(tokens, &[(IMAGE_POSITION_WEIGHT, sinusoidal_2d(&positions, width))]);
    mean_pool(tokens, &ward_labels(&guide, BUDGET))
}

pub(crate) fn text_window(tokens: &[Vec<f32>]) -> Vectors {
    let tokens = units(tokens);
    if tokens.len() <= BUDGET {
        return tokens;
    }
    let width = tokens[0].len();
    let guide = blend(&tokens, &[(TEXT_POSITION_WEIGHT, sinusoidal_time(&spread(tokens.len()), width))]);
    mean_pool(&tokens, &ward_labels(&guide, BUDGET))
}

pub(crate) fn merge(parts: Vec<Vectors>) -> Vectors {
    let parts: Vec<Vectors> = parts.into_iter().filter(|part| !part.is_empty()).collect();
    let count = parts.len();
    let times: Vec<f32> = parts
        .iter()
        .enumerate()
        .flat_map(|(index, part)| std::iter::repeat_n(index as f32 / (count.max(2) - 1) as f32, part.len()))
        .collect();
    let values: Vectors = parts.into_iter().flatten().collect();
    if count <= 1 || values.len() <= BUDGET {
        return units(&values);
    }
    let width = values[0].len();
    let guide = blend(&values, &[(MERGE_TIME_WEIGHT, sinusoidal_time(&times, width))]);
    mean_pool(&values, &ward_labels(&guide, BUDGET))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ward_merges_the_closest_points_first() {
        let points = vec![
            vec![0.0, 0.0],
            vec![0.1, 0.0],
            vec![5.0, 5.0],
            vec![5.1, 5.0],
            vec![10.0, 0.0],
        ];
        let labels = ward_labels(&points, 3);
        assert_eq!(labels[0], labels[1]);
        assert_eq!(labels[2], labels[3]);
        assert_ne!(labels[0], labels[2]);
        assert_ne!(labels[4], labels[0]);
        assert_ne!(labels[4], labels[2]);
    }
}
